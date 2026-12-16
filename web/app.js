// The web UI's one script. Pages are built on the server; this draws the command forms and follows a job.
// Every value is set with textContent, never as HTML.

const el = (tag, attributes = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value === false || value === undefined) continue;
    node.setAttribute(name, value === true ? '' : value);
  }
  node.append(...children.filter((child) => child !== undefined));
  return node;
};

const basename = (path) => path.split(/[\\/]/).pop() ?? path;

const needsConfirm = (info, form) => info.confirm === 'always' || (info.confirm !== undefined && !form.elements[info.confirm.unless]?.checked);

function argvOf(info, form, dir) {
  const argv = [info.name, '--server', dir];
  for (const [name, option] of Object.entries(info.options)) {
    if (name === 'server' || name === 'json') continue;
    const field = form.elements[name];
    if (option.type === 'boolean') {
      if (field.checked) argv.push(`--${name}`);
    } else if (option.multiple === true) {
      for (const value of field.value.split('\n').map((line) => line.trim()).filter((line) => line !== '')) argv.push(`--${name}`, value);
    } else if (field.value.trim() !== '') {
      argv.push(`--${name}`, field.value.trim());
    }
  }
  return argv;
}

function field(name, option, required) {
  const label = `--${name}${required ? ' (required)' : ''}`;
  if (option.type === 'boolean') return el('label', { class: 'option' }, el('input', { type: 'checkbox', name }), ` ${label}`);
  const input = option.multiple === true ? el('textarea', { name, rows: '2', placeholder: 'one per line', required }) : el('input', { type: 'text', name, required });
  return el('label', { class: 'option' }, `${label} `, input);
}

function commandForm(info, folder, onRun) {
  const form = el('form', { class: 'command-form', 'data-command': info.name });
  for (const [name, option] of Object.entries(info.options)) {
    if (name === 'server' || name === 'json') continue;
    form.append(field(name, option, info.required.includes(name)));
  }
  form.append(el('button', { type: 'submit' }, `Run ${info.name}`));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    let confirm;
    if (needsConfirm(info, form)) {
      confirm = window.prompt(`${info.name} pushes or opens a pull request. Type "${folder.name}" to run it.`) ?? '';
      if (confirm === '') return;
    }
    onRun(argvOf(info, form, folder.dir), confirm);
  });
  return el('details', { id: `command-${info.name}` }, el('summary', {}, el('strong', {}, info.name), ` · ${info.summary}`), form);
}

function prefill(section) {
  const params = new URLSearchParams(window.location.search);
  const name = params.get('command');
  const details = name === null ? null : section.querySelector(`#command-${CSS.escape(name)}`);
  if (details === null) return;
  details.open = true;
  const form = details.querySelector('form');
  for (const [key, value] of params) {
    const input = form.elements[key];
    if (key === 'command' || input === undefined) continue;
    if (input.type === 'checkbox') input.checked = value === '1';
    else input.value = input.value === '' ? value : `${input.value}\n${value}`;
  }
  details.scrollIntoView();
}

function resultLinks(result, folder) {
  const links = [];
  if (result?.reports?.json !== undefined) links.push(el('a', { href: `/servers/${encodeURIComponent(folder.name)}/reports/${encodeURIComponent(basename(result.reports.json))}` }, basename(result.reports.json)));
  if (typeof result?.run === 'string') links.push(el('a', { href: `/servers/${encodeURIComponent(folder.name)}/runs/${encodeURIComponent(basename(result.run).replace(/\.json$/, ''))}` }, `run ${basename(result.run).replace(/\.json$/, '')}`));
  return links.flatMap((link, index) => (index === 0 ? [' · → ', link] : [' · ', link]));
}

function follow(panel, job, folder) {
  const log = el('pre', { class: 'log' });
  const status = el('p', { class: 'dim' }, 'running…');
  const copy = el('button', { type: 'button', class: 'copy' }, 'copy');
  copy.addEventListener('click', () => void navigator.clipboard.writeText(job.commandLine).then(() => (copy.textContent = 'copied')));
  const progress = el('div', { class: 'progress' });
  panel.replaceChildren(el('h2', {}, 'Job'), el('div', { class: 'command-line' }, el('pre', { class: 'command' }, el('code', {}, `$ ${job.commandLine}`)), copy), progress, log, status);
  panel.hidden = false;
  const events = new EventSource(`/api/jobs/${encodeURIComponent(job.id)}/events`);
  events.addEventListener('stderr', (event) => log.append(`${JSON.parse(event.data)}\n`));
  events.addEventListener('progress', (event) => {
    // Built by renderFactoryProgressHtml on the server, which escapes every value.
    progress.innerHTML = JSON.parse(event.data).html;
  });
  events.addEventListener('done', (event) => {
    events.close();
    const done = JSON.parse(event.data);
    const ok = done.exitCode === 0;
    status.className = ok ? 'ok' : 'error';
    status.replaceChildren(`${ok ? '✓' : '✗'} exit ${done.exitCode}`, ...resultLinks(done.result, folder));
  });
}

async function start(panel, folder, argv, confirm) {
  const response = await fetch('/api/jobs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ argv, ...(confirm === undefined ? {} : { confirm }) }) });
  if (response.status !== 201) {
    panel.replaceChildren(el('h2', {}, 'Job'), el('pre', { class: 'error' }, await response.text()));
    panel.hidden = false;
    return;
  }
  follow(panel, await response.json(), folder);
}

async function init(section) {
  const folder = { dir: section.dataset.serverDir, name: section.dataset.serverName };
  const panel = document.getElementById('job');
  const commands = (await (await fetch('/api/commands')).json()).filter((info) => info.cliOnly !== true && info.options.server !== undefined && info.options.server.multiple !== true);
  section.replaceChildren(el('h2', {}, 'Run a command'), ...commands.map((info) => commandForm(info, folder, (argv, confirm) => void start(panel, folder, argv, confirm))));
  prefill(section);
}

const section = document.getElementById('commands');
if (section !== null) void init(section);
