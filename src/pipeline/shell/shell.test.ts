import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { PassThrough } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFakeModel } from '../../../test/fake-model.js';
import { createRepoFixture, createServerFolderFixture, fixtureToolLister, type RepoFixture } from '../../../test/fixtures.js';
import { A_TERMINAL } from '../../../test/terminal.js';
import { createJsonlDeadLetterSink } from '../../mcp/index.js';
import { runCli } from '../cli.js';
import { adapt } from '../commands/adapt.js';
import { globFiles } from '../source-files.js';
import { catalogOf } from './catalog.js';
import { listDirectory } from './list-directory.js';
import { runShell, type ShellDeps } from './shell.js';

const CLOCK = new Date('2026-10-01T00:00:00.000Z');

type Terminal = { readonly input: PassThrough; readonly output: PassThrough; readonly text: () => string };

function aTerminal(): Terminal {
  const input = new PassThrough();
  const output = new PassThrough();
  let written = '';
  output.on('data', (chunk: Buffer) => (written += chunk.toString('utf8')));
  return { input, output, text: () => stripVTControlCharacters(written) };
}

const writeFileIn = async (path: string, text: string): Promise<void> => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text, 'utf8');
};

function shellDeps(terminal: Terminal, home: string, cwd: string, runs: (readonly string[])[] = []): ShellDeps {
  const print = (line: string) => terminal.output.write(`${line}\n`);
  const adaptDeps = {
    ...A_TERMINAL,
    clock: () => CLOCK,
    env: {},
    readFile: (path: string) => readFile(path, 'utf8'),
    writeFile: writeFileIn,
    stdout: () => undefined,
    stderr: print,
    glob: globFiles,
    realpath,
    createToolLister: () => fixtureToolLister,
    createModel: () => createFakeModel(),
    createDeadLetterSink: createJsonlDeadLetterSink,
  };
  return {
    input: terminal.input,
    output: terminal.output,
    terminal: true,
    colour: false,
    version: '0.1.0',
    models: { kind: 'none' },
    columns: 100,
    catalog: catalogOf({ adapt }),
    runCommand: async (argv) => {
      runs.push(argv);
      const stdout: string[] = [];
      const exitCode = await runCli(argv, { commands: { adapt: (args) => adapt(args, { ...adaptDeps, stdout: (line) => stdout.push(line) }) }, stderr: print });
      return { exitCode, stdout };
    },
    readFile: (path) => readFile(path, 'utf8'),
    writeFile: writeFileIn,
    listDir: listDirectory,
    home,
    cwd,
  };
}

describe('runShell', () => {
  let repo: RepoFixture;
  let server: RepoFixture;
  let home: string;

  beforeAll(async () => {
    repo = await createRepoFixture({ mcp: 'healthy', config: 'healthy', api: 'v1' });
    server = await createServerFolderFixture('orders', repo.path);
    home = await mkdtemp(join(tmpdir(), 'home-'));
  });

  afterAll(async () => {
    await Promise.all([repo.cleanup(), server.cleanup(), rm(home, { recursive: true, force: true })]);
  });

  it('runShell_serverThenAdaptRulesOnlyThenExit_showsTheSummaryNotTheJson', async () => {
    const terminal = aTerminal();
    const runs: (readonly string[])[] = [];
    const done = runShell(shellDeps(terminal, home, tmpdir(), runs));

    terminal.input.write(`/server ${server.path}\nadapt --rules-only\n/exit\n`);

    expect(await done).toBe(0);
    expect(runs).toEqual([['adapt', '--rules-only', '--server', server.path]]);
    const text = terminal.text();
    expect(text).toContain(`server folder: orders (repo ${repo.path})`);
    expect(text).toContain('adapt · orders · 2026-09-03 → 2026-10-01 · rules only');
    expect(text).not.toContain('"reports"');
  });

  it('runShell_commandBeforeAnyServer_letsTheCommandAskForIt', async () => {
    const terminal = aTerminal();
    const done = runShell(shellDeps(terminal, home, tmpdir()));

    terminal.input.write('adapt --rules-only\n/exit\n');

    expect(await done).toBe(0);
    expect(terminal.text()).toContain('Usage: self-maintaining-mcp adapt --server <dir>');
    expect(terminal.text()).toContain('exit 2');
  });

  it('runShell_startedInAServerFolder_usesItAndShowsItInTheBanner', async () => {
    const terminal = aTerminal();
    const runs: (readonly string[])[] = [];
    const done = runShell(shellDeps(terminal, home, server.path, runs));

    terminal.input.write('adapt --rules-only\n/exit\n');

    expect(await done).toBe(0);
    expect(terminal.text()).toContain(` server  orders ${server.path} · `);
    expect(runs).toEqual([['adapt', '--rules-only', '--server', server.path]]);
  });

  it('runShell_opens_withTheBannerForItsModelsAndFolder', async () => {
    const terminal = aTerminal();
    const deps = shellDeps(terminal, home, tmpdir());
    const done = runShell({ ...deps, models: { kind: 'set', provider: 'openrouter', models: { analyser: 'fake/analyser' } } });

    terminal.input.write('/exit\n');

    expect(await done).toBe(0);
    const text = terminal.text();
    expect(text).toContain('███╗   ███╗');
    expect(text).toContain(' self-maintaining-mcp 0.1.0');
    expect(text).toContain(' models  openrouter · analyser fake/analyser');
    expect(text).toContain(' server  none: /server <dir>');
  });

  it('runShell_folderUnderHome_isShownWithATilde', async () => {
    const terminal = aTerminal();
    const done = runShell(shellDeps(terminal, dirname(server.path), server.path));

    terminal.input.write('/exit\n');

    expect(await done).toBe(0);
    expect(terminal.text()).toContain(` server  orders ${join('~', basename(server.path))} · `);
  });

  it('runShell_serverThatIsNotAServerFolder_saysSoAndKeepsTheLastOne', async () => {
    const terminal = aTerminal();
    const runs: (readonly string[])[] = [];
    const done = runShell(shellDeps(terminal, home, tmpdir(), runs));

    terminal.input.write(`/server ${server.path}\n/server ${home}\nadapt --rules-only\n/exit\n`);

    expect(await done).toBe(0);
    expect(terminal.text()).toContain(`${home} is not a server folder: no pipeline.yaml`);
    expect(runs[0]).toEqual(['adapt', '--rules-only', '--server', server.path]);
  });

  it('runShell_helpReportsAndUnknownSlash_answerWithoutRunningACommand', async () => {
    const terminal = aTerminal();
    const runs: (readonly string[])[] = [];
    const done = runShell(shellDeps(terminal, home, tmpdir(), runs));

    terminal.input.write(`/help\n/reports\n/server ${server.path}\nadapt --rules-only\n/reports\n/nope\n/exit\n`);

    expect(await done).toBe(0);
    const text = terminal.text();
    expect(text).toContain('adapt --server <dir> [--since <iso>]');
    expect(text).toContain('/server <dir>');
    expect(text).toContain('no server folder: /server <dir>');
    expect(text).toContain('2026-10-01-adapt.json  latest');
    expect(text).toContain('unknown command /nope: /help lists them');
    expect(runs).toHaveLength(1);
  });

  it('runShell_unterminatedQuote_saysSoWithoutRunningIt', async () => {
    const terminal = aTerminal();
    const runs: (readonly string[])[] = [];
    const done = runShell(shellDeps(terminal, home, tmpdir(), runs));

    terminal.input.write('adapt "open\n/exit\n');

    expect(await done).toBe(0);
    expect(terminal.text()).toContain('unterminated quote');
    expect(runs).toEqual([]);
  });

  it('runShell_ctrlCAtThePrompt_keepsTheShellOpen', async () => {
    const terminal = aTerminal();
    const done = runShell(shellDeps(terminal, home, tmpdir()));

    terminal.input.write('adap\u0003');
    terminal.input.write('/exit\n');

    expect(await done).toBe(0);
    expect(terminal.text()).toContain('/exit or Ctrl-D to leave');
  });

  it('runShell_commandStoppedByCtrlC_saysStoppedAndKeepsTheShellOpen', async () => {
    const terminal = aTerminal();
    const deps = shellDeps(terminal, home, tmpdir());
    const runs: (readonly string[])[] = [];
    const done = runShell({ ...deps, runCommand: (argv) => (runs.push(argv), Promise.resolve({ exitCode: 130, stdout: [] })) });

    terminal.input.write(`adapt --server ${server.path}\n/help\n/exit\n`);

    expect(await done).toBe(0);
    expect(terminal.text()).toContain('\nstopped\n');
    expect(terminal.text()).toContain('Commands, typed without the program name:');
    expect(runs).toHaveLength(1);
  });

  it('runShell_commandWithoutASummary_showsItsJson', async () => {
    const terminal = aTerminal();
    const deps = shellDeps(terminal, home, tmpdir());
    const done = runShell({ ...deps, runCommand: () => Promise.resolve({ exitCode: 0, stdout: ['{"observation":"x"}'] }) });

    terminal.input.write('collect-spec --spec a.yaml\n/exit\n');

    expect(await done).toBe(0);
    expect(terminal.text()).toContain('{"observation":"x"}');
  });

  it('runShell_ctrlD_leaves', async () => {
    const terminal = aTerminal();
    const done = runShell(shellDeps(terminal, home, tmpdir()));

    terminal.input.write('\u0004');

    expect(await done).toBe(0);
  });

  it('runShell_history_isSavedAndLoadedNextTime', async () => {
    const own = await mkdtemp(join(tmpdir(), 'home-'));
    try {
      const first = aTerminal();
      const firstDone = runShell(shellDeps(first, own, tmpdir()));
      first.input.write('/help\n/reports\n/exit\n');
      await firstDone;
      const saved = await readFile(join(own, '.self-maintaining-mcp', 'history'), 'utf8');

      const second = aTerminal();
      const secondDone = runShell(shellDeps(second, own, tmpdir()));
      second.input.write('\u001b[A\u001b[A\r');
      second.input.write('/exit\n');
      await secondDone;

      expect(saved).toBe('/help\n/reports\n/exit\n');
      expect(second.text()).toContain('no server folder: /server <dir>');
    } finally {
      await rm(own, { recursive: true, force: true });
    }
  });
});
