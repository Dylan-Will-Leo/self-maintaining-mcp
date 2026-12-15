import { join } from 'node:path';
import { serverFolderPaths } from '../server-folder.js';
import { type CommandCatalog, SLASH_COMMANDS } from './catalog.js';
import { LATEST } from './command-args.js';

export type DirEntry = { readonly name: string; readonly isDirectory: boolean };

export type CompletionDeps = {
  readonly catalog: CommandCatalog;
  readonly server?: string;
  readonly home: string;
  readonly listDir: (dir: string) => Promise<readonly DirEntry[]>;  // empty for a folder that doesn't exist
};

// readline's completer result: the candidates, and the text they replace.
export type Completion = [readonly string[], string];

const startingWith = (candidates: readonly string[], partial: string): readonly string[] => candidates.filter((candidate) => candidate.startsWith(partial));

// The folder to list for a partly typed path: what's before its last separator, with `~` as the home folder.
function folderOf(prefix: string, home: string): string {
  if (prefix === '') return '.';
  if (prefix === '~/' || prefix === '~\\') return home;
  if (prefix.startsWith('~/') || prefix.startsWith('~\\')) return join(home, prefix.slice(2), '.');
  return join(prefix, '.');
}

async function completePath(partial: string, deps: CompletionDeps): Promise<readonly string[]> {
  const cut = Math.max(partial.lastIndexOf('/'), partial.lastIndexOf('\\')) + 1;
  const [prefix, base] = [partial.slice(0, cut), partial.slice(cut)];
  const entries = await deps.listDir(folderOf(prefix, deps.home));
  return entries
    .filter(({ name }) => name.startsWith(base) && (base.startsWith('.') || !name.startsWith('.')))
    .map(({ name, isDirectory }) => `${prefix}${name}${isDirectory ? '/' : ''}`);
}

async function completeReport(partial: string, deps: CompletionDeps): Promise<readonly string[]> {
  if (deps.server === undefined) return startingWith([LATEST, ...(await completePath(partial, deps))], partial);
  const dir = serverFolderPaths(deps.server).reports;
  const reports = (await deps.listDir(dir)).filter(({ name, isDirectory }) => !isDirectory && name.endsWith('.json')).map(({ name }) => join(dir, name));
  return startingWith([LATEST, ...reports], partial);
}

async function completeArgument(command: string, previous: string | undefined, partial: string, deps: CompletionDeps): Promise<readonly string[]> {
  if (command === '/server') return previous === command ? completePath(partial, deps) : [];
  const options = deps.catalog[command]?.options;
  if (options === undefined) return [];
  if (partial.startsWith('-')) return startingWith(Object.keys(options).map((name) => `--${name}`), partial);
  const flag = previous?.startsWith('--') === true ? previous.slice(2) : undefined;
  const option = flag === undefined ? undefined : options[flag];
  if (option?.type !== 'string') return [];
  return flag === 'report' ? completeReport(partial, deps) : completePath(partial, deps);
}

/** Tab completion: commands and slash commands first, then a command's flags, report files after `--report`, and paths. */
export async function complete(line: string, deps: CompletionDeps): Promise<Completion> {
  const words = line.trimStart().split(/\s+/);
  const partial = words.at(-1) ?? '';
  const [command] = words;
  if (words.length <= 1 || command === undefined) return [startingWith([...Object.keys(deps.catalog), ...SLASH_COMMANDS.map(({ name }) => name)], partial), partial];
  return [await completeArgument(command, words.at(-2), partial, deps), partial];
}
