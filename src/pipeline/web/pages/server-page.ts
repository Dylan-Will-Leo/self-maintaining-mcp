import type { DeadLetter } from '../../../shared/index.js';
import { type DeadLetterLine, isFailed, type ReportFile, type RunFile, type ServerFolderView } from '../server-folders.js';
import { type Html, html, page } from './html.js';
import { runOutcomes } from './home-page.js';
import { command, none, reportHref, runHref, urgencyCounts } from './parts.js';

const reportRow = (folder: string, file: ReportFile): Html =>
  isFailed(file)
    ? html`<tr><td>${file.file}</td><td colspan="3" class="error">fails its schema</td></tr>`
    : html`<tr><td><a href="${reportHref(folder, file.file)}">${file.file}</a></td><td>${file.kind}</td><td>${file.report.generatedAt}</td><td>${urgencyCounts(file.report.findings)}</td></tr>`;

const runRow = (folder: string, file: RunFile): Html =>
  isFailed(file)
    ? html`<tr><td>${file.file}</td><td colspan="2" class="error">fails its schema</td></tr>`
    : html`<tr><td><a href="${runHref(folder, file.file)}">${file.run.id}</a></td><td>${file.run.branch}</td><td>${runOutcomes(file.run)}</td></tr>`;

// replay re-runs an analyser's failed step over its window. A work item, or a spec dead letter, has no window to replay.
export const replayArgv = (dir: string, deadLetter: DeadLetter): readonly string[] | undefined =>
  deadLetter.method !== 'work-item' && 'window' in deadLetter ? ['replay', '--server', dir, '--dead-letter', deadLetter.id] : undefined;

function deadLetterRow(dir: string, entry: DeadLetterLine): Html {
  if ('error' in entry) return html`<tr><td>line ${entry.line}</td><td colspan="3" class="error">${entry.error}</td></tr>`;
  const { deadLetter } = entry;
  const source = deadLetter.method === 'work-item' ? `${deadLetter.agent} · ${deadLetter.step}` : `${deadLetter.analyser} · ${deadLetter.method}`;
  const replay = replayArgv(dir, deadLetter);
  const button = html`<a class="button" href="?command=replay&amp;dead-letter=${encodeURIComponent(deadLetter.id)}#commands">replay</a>`;
  return html`<tr>
<td><code>${deadLetter.id}</code><br><span class="dim">${deadLetter.generatedAt}</span></td>
<td>${source}</td>
<td>${deadLetter.reason}</td>
<td>${replay === undefined ? none('—') : html`${command(replay)}${button}`}</td>
</tr>
`;
}

const section = (title: string, rows: readonly Html[], head: Html): Html =>
  html`<h2>${title}</h2>
${rows.length === 0 ? html`<p>${none()}</p>` : html`<table><thead>${head}</thead><tbody>${rows}</tbody></table>`}`;

export function renderServerPage(folder: ServerFolderView): string {
  return page(
    folder.name,
    html`<h1>${folder.name}</h1>
<p class="dim"><code>${folder.dir}</code></p>
${folder.error === undefined ? '' : html`<p class="error">failed to load: ${folder.error}</p>`}
<section id="commands" data-server-dir="${folder.dir}" data-server-name="${folder.name}"><h2>Run a command</h2><p class="dim">Loading the commands…</p></section>
<section id="job" hidden></section>
${section('Reports', folder.reports.map((file) => reportRow(folder.name, file)), html`<tr><th>Report</th><th>Kind</th><th>Generated</th><th>Findings</th></tr>`)}
${section('Code factory runs', folder.runs.map((file) => runRow(folder.name, file)), html`<tr><th>Run</th><th>Branch</th><th>Outcome</th></tr>`)}
${section('Dead letters', folder.deadLetters.map((entry) => deadLetterRow(folder.dir, entry)), html`<tr><th>Dead letter</th><th>From</th><th>Reason</th><th>Replay</th></tr>`)}`,
  );
}
