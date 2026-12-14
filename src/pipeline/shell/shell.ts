import { isAbsolute, relative, resolve } from 'node:path';
import { createInterface, type Interface } from 'node:readline';
import { errorReason } from '../../shared/index.js';
import { isMissing } from '../folder-files.js';
import { serverFolderPaths } from '../server-folder.js';
import { type BannerModels, renderBanner } from '../ui/banner.js';
import { paletteFor, type Palette } from '../ui/terminal.js';
import { type CommandCatalog, SUMMARY_COMMANDS } from './catalog.js';
import { asksForLatest, latestReports, prepareArgv, serverFor } from './command-args.js';
import { complete, type DirEntry } from './complete.js';
import { HISTORY_SIZE, historyPath, parseHistory, renderHistory } from './history.js';
import { parseLine } from './parse-line.js';
import { checkServerFolder, renderHelp, renderReports } from './slash-commands.js';

// What a shell sees when a command is stopped by Ctrl-C, as bash reports it: 128 + SIGINT.
export const INTERRUPTED_EXIT = 130;

export type CommandResult = { readonly exitCode: number; readonly stdout: readonly string[] };

export type ShellDeps = {
  readonly input: NodeJS.ReadableStream;
  readonly output: NodeJS.WritableStream;
  readonly terminal: boolean;
  readonly colour: boolean;
  readonly version: string;
  readonly models: BannerModels;
  readonly columns: number;
  readonly catalog: CommandCatalog;
  readonly runCommand: (argv: readonly string[]) => Promise<CommandResult>;  // a command's summary goes straight to the terminal; its stdout comes back
  readonly readFile: (path: string) => Promise<string>;
  readonly writeFile: (path: string, text: string) => Promise<void>;  // creates missing parent folders
  readonly listDir: (dir: string) => Promise<readonly DirEntry[]>;
  readonly home: string;
  readonly cwd: string;
};

type Session = {
  readonly deps: ShellDeps;
  readonly palette: Palette;
  readonly print: (text: string) => void;
  server: string | undefined;  // the one thing a line can change
};

const PROMPT = '❯ ';
const ERASE_LINE = '\u001b[2K';

async function loadHistory(deps: ShellDeps): Promise<readonly string[]> {
  try {
    return parseHistory(await deps.readFile(historyPath(deps.home)));
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
}

const listDir = (session: Session, dir: string) => session.deps.listDir(resolve(session.deps.cwd, dir));

async function runCommand(session: Session, argv: readonly string[]): Promise<void> {
  const { deps, print, palette } = session;
  const target = serverFor(argv, session.server);
  const reportFiles = target !== undefined && asksForLatest(argv) ? (await listDir(session, serverFolderPaths(target).reports)).map(({ name }) => name) : [];
  const prepared = prepareArgv(argv, { catalog: deps.catalog, ...(session.server === undefined ? {} : { server: session.server }), reportFiles });
  if ('error' in prepared) {
    print(palette.yellow(prepared.error));
    return;
  }
  const result = await deps.runCommand(prepared.argv);
  if (!SUMMARY_COMMANDS.includes(argv[0] ?? '')) {
    for (const line of result.stdout) print(palette.dim(line));
  }
  if (result.exitCode === INTERRUPTED_EXIT) print(palette.dim('\nstopped'));
  else if (result.exitCode !== 0) print(palette.dim(`exit ${result.exitCode}`));
}

async function setServer(session: Session, path: string | undefined): Promise<void> {
  if (path === undefined) {
    session.print(session.server === undefined ? 'no server folder: /server <dir>' : `server folder: ${session.server}`);
    return;
  }
  const check = await checkServerFolder(path, session.deps);
  if ('error' in check) {
    session.print(session.palette.yellow(check.error));
    return;
  }
  session.server = fromCwd(check.dir, session.deps.cwd);
  session.print(check.message);
}

// Returns false once the shell should close.
async function runSlash(session: Session, name: string, args: readonly string[]): Promise<boolean> {
  switch (name) {
    case 'exit':
      return false;
    case 'server':
      await setServer(session, args[0]);
      return true;
    case 'help':
      session.print(renderHelp(session.deps.catalog));
      return true;
    case 'reports': {
      const entries = session.server === undefined ? [] : await listDir(session, serverFolderPaths(session.server).reports);
      session.print(renderReports(session.server, entries));
      return true;
    }
    default:
      session.print(session.palette.yellow(`unknown command /${name}: /help lists them`));
      return true;
  }
}

async function runLine(session: Session, line: string): Promise<boolean> {
  const parsed = parseLine(line);
  switch (parsed.kind) {
    case 'empty':
      return true;
    case 'error':
      session.print(session.palette.yellow(parsed.message));
      return true;
    case 'slash':
      return runSlash(session, parsed.name, parsed.args);
    case 'command':
      try {
        await runCommand(session, parsed.argv);
      } catch (error) {
        session.print(session.palette.red(`${parsed.argv[0] ?? ''} failed: ${errorReason(error)}`));
      }
      return true;
    default: {
      const unhandled: never = parsed;
      return unhandled;
    }
  }
}

function openReadline(session: Session, history: readonly string[]): { readonly rl: Interface; readonly saved: () => Promise<void> } {
  const { deps } = session;
  const rl = createInterface({
    input: deps.input,
    output: deps.output,
    terminal: deps.terminal,
    prompt: session.palette.cyan(PROMPT),
    history: [...history],
    historySize: HISTORY_SIZE,
    completer: (line: string, callback: (error: Error | null, result?: [string[], string]) => void) => {
      complete(line, { catalog: deps.catalog, ...(session.server === undefined ? {} : { server: session.server }), home: deps.home, listDir: (dir) => listDir(session, dir) }).then(
        ([hits, partial]) => {
          callback(null, [[...hits], partial]);
        },
        (error: unknown) => {
          callback(error instanceof Error ? error : new Error(String(error)));
        },
      );
    },
  });
  let saving = Promise.resolve();
  rl.on('history', (lines: string[]) => {
    saving = saving
      .then(() => deps.writeFile(historyPath(deps.home), renderHistory(lines)))
      .catch((error: unknown) => {
        session.print(session.palette.yellow(`history not saved: ${errorReason(error)}`));
      });
  });
  // Ctrl-C at the prompt clears the line. A running command gets the signal from the terminal itself.
  rl.on('SIGINT', () => {
    rl.write(null, { ctrl: true, name: 'e' });
    rl.write(null, { ctrl: true, name: 'u' });
    // Clearing the line redraws an empty prompt: overwrite it with the hint.
    deps.output.write(`\r${ERASE_LINE}`);
    session.print(session.palette.dim('(/exit or Ctrl-D to leave)'));
    rl.prompt();
  });
  return { rl, saved: () => saving };
}

// A server folder inside the current one is passed to commands relative to it, so their report paths stay short.
function fromCwd(dir: string, cwd: string): string {
  const path = relative(cwd, dir);
  if (path === '') return '.';
  return path.startsWith('..') || isAbsolute(path) ? dir : path;
}

const CURRENT_FOLDER = '(current folder)';

async function bannerServer(session: Session, folder: { readonly dir: string; readonly name: string }) {
  const reports = await listDir(session, serverFolderPaths(folder.dir).reports);
  return { name: folder.name, dir: CURRENT_FOLDER, latestReports: latestReports(reports.map(({ name }) => name)) };
}

/** The interactive shell: reads lines until `/exit` or Ctrl-D, running each through the same commands as the command line. */
export async function runShell(deps: ShellDeps): Promise<number> {
  const palette = paletteFor({ colour: deps.colour, width: 80 });
  const session: Session = { deps, palette, print: (text) => deps.output.write(`${text}\n`), server: undefined };
  const startedIn = await checkServerFolder(deps.cwd, deps);
  if (!('error' in startedIn)) session.server = fromCwd(startedIn.dir, deps.cwd);
  const server = 'error' in startedIn ? undefined : await bannerServer(session, startedIn);
  session.print(renderBanner({ version: deps.version, models: deps.models, ...(server === undefined ? {} : { server }) }, { colour: deps.colour, width: deps.columns }));
  session.print('');
  const { rl, saved } = openReadline(session, await loadHistory(deps));
  const input = { closed: false };  // the input can end, closing readline, while lines it already read are still queued
  rl.on('close', () => {
    input.closed = true;
  });
  rl.prompt();
  for await (const line of rl) {
    if (!input.closed) rl.pause();
    if (!(await runLine(session, line))) break;
    if (input.closed) continue;
    rl.resume();
    rl.prompt();
  }
  if (!input.closed) rl.close();
  await saved();
  return 0;
}
