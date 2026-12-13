import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import { errorReason } from '../../shared/index.js';
import { isMissing } from '../folder-files.js';
import { PipelineConfigSchema } from '../pipeline-config.js';
import { serverFolderPaths } from '../server-folder.js';
import { type CommandCatalog, SLASH_COMMANDS } from './catalog.js';
import { latestReports, reportsNewestFirst } from './command-args.js';
import type { DirEntry } from './complete.js';

const USAGE_PREFIX = 'Usage: self-maintaining-mcp ';

export type ServerCheck = { readonly dir: string; readonly name: string; readonly message: string } | { readonly error: string };

export const expandHome = (path: string, home: string): string => (path === '~' ? home : /^~[/\\]/.test(path) ? join(home, path.slice(2)) : path);

/** Checks that a folder is a server folder by reading its pipeline.yaml, and says which server and repo it holds. */
export async function checkServerFolder(path: string, context: { readonly home: string; readonly cwd: string; readonly readFile: (path: string) => Promise<string> }): Promise<ServerCheck> {
  const dir = resolve(context.cwd, expandHome(path, context.home));
  const pipelinePath = serverFolderPaths(dir).pipeline;
  let text: string;
  try {
    text = await context.readFile(pipelinePath);
  } catch (error) {
    if (isMissing(error) || (error instanceof Error && 'code' in error && error.code === 'ENOTDIR')) return { error: `${dir} is not a server folder: no pipeline.yaml` };
    return { error: `${pipelinePath}: ${errorReason(error)}` };
  }
  let yaml: unknown;
  try {
    yaml = parse(text);
  } catch (error) {
    return { error: `${pipelinePath}: not YAML: ${errorReason(error)}` };
  }
  const config = PipelineConfigSchema.safeParse(yaml);
  if (!config.success) return { error: `${pipelinePath}: ${z.prettifyError(config.error)}` };
  return { dir, name: config.data.server, message: `server folder: ${config.data.server} (repo ${config.data.repo})` };
}

export function renderHelp(catalog: CommandCatalog): string {
  const commands = Object.values(catalog).map(({ usage }) => `  ${usage.startsWith(USAGE_PREFIX) ? usage.slice(USAGE_PREFIX.length) : usage}`);
  const width = Math.max(...SLASH_COMMANDS.map(({ name, args }) => `${name} ${args}`.trimEnd().length));
  const slash = SLASH_COMMANDS.map(({ name, args, help }) => `  ${`${name} ${args}`.trimEnd().padEnd(width)}  ${help}`);
  return [
    'Commands, typed without the program name:',
    ...commands,
    '',
    '--server defaults to the shell\'s server folder. --report latest picks the newest adapt and spec reports.',
    '',
    ...slash,
  ].join('\n');
}

export function renderReports(server: string | undefined, entries: readonly DirEntry[]): string {
  if (server === undefined) return 'no server folder: /server <dir>';
  const names = entries.filter(({ isDirectory }) => !isDirectory).map(({ name }) => name);
  const reports = reportsNewestFirst(names);
  if (reports.length === 0) return `no reports in ${serverFolderPaths(server).reports}: run adapt or spec first`;
  const latest = new Set(latestReports(names));
  return reports.map((name) => `  ${name}${latest.has(name) ? '  latest' : ''}`).join('\n');
}
