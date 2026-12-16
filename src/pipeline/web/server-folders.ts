import { join } from 'node:path';
import { z } from 'zod';
import { type SpecReport, SpecReportSchema } from '../../api/index.js';
import { CodeFactoryRunSchema } from '../../code-factory/index.js';
import { type AdaptReport, AdaptReportSchema } from '../../mcp/index.js';
import { type DeadLetter, DeadLetterSchema, errorReason } from '../../shared/index.js';
import { isMissing } from '../folder-files.js';
import { loadServerFolder, serverFolderPaths } from '../server-folder.js';

export type FileEntry = { readonly name: string; readonly isDirectory: boolean; readonly modifiedMs: number };

export type WebFileDeps = {
  readonly readFile: (path: string) => Promise<string>;
  readonly listFiles: (dir: string) => Promise<readonly FileEntry[]>;  // a missing folder has none
};

export type ServerFolderDeps = WebFileDeps & { readonly defaults: string };  // config/adapt.yaml text

type Failed = { readonly file: string; readonly error: string };

export type ReportFile =
  | { readonly file: string; readonly kind: 'adapt'; readonly report: AdaptReport }
  | { readonly file: string; readonly kind: 'spec'; readonly report: SpecReport }
  | Failed;

// As the schema parses it: a run's dead letters name any analyser, from either area.
export type ParsedRun = z.output<typeof CodeFactoryRunSchema>;

export type RunFile = { readonly file: string; readonly run: ParsedRun } | Failed;

export type DeadLetterLine = { readonly line: number; readonly deadLetter: DeadLetter } | { readonly line: number; readonly error: string };

export type ServerFolderView = {
  readonly name: string;  // the folder's name under --servers
  readonly dir: string;
  readonly server?: string;  // pipeline.yaml's server, once the folder loads
  readonly error?: string;  // why the folder failed to load
  readonly reports: readonly ReportFile[];  // newest first
  readonly runs: readonly RunFile[];  // newest first
  readonly deadLetters: readonly DeadLetterLine[];  // in file order
};

export const isFailed = (file: ReportFile | RunFile): file is Failed => 'error' in file;

const PIPELINE_FILE = 'pipeline.yaml';

/** The folders under `servers` that hold a pipeline.yaml, by name. */
export async function serverFolderNames(servers: string, deps: WebFileDeps): Promise<readonly string[]> {
  const folders = (await deps.listFiles(servers)).filter((entry) => entry.isDirectory && !entry.name.startsWith('.'));
  const withPipeline = await Promise.all(folders.map(async ({ name }) => ((await deps.listFiles(join(servers, name))).some((file) => file.name === PIPELINE_FILE) ? [name] : [])));
  return withPipeline.flat().toSorted();
}

export async function listServerFolders(servers: string, deps: ServerFolderDeps): Promise<readonly ServerFolderView[]> {
  return Promise.all((await serverFolderNames(servers, deps)).map((name) => readServerFolderView(servers, name, deps)));
}

export async function readServerFolderView(servers: string, name: string, deps: ServerFolderDeps): Promise<ServerFolderView> {
  const dir = join(servers, name);
  const paths = serverFolderPaths(dir);
  const [loaded, reports, runs, deadLetters] = await Promise.all([
    loadServerFolder(dir, { readFile: deps.readFile, defaults: deps.defaults }).then(
      (folder) => ({ server: folder.pipeline.server }),
      (error: unknown) => ({ error: errorReason(error) }),
    ),
    readJsonFiles(paths.reports, deps, parseReport),
    readJsonFiles(paths.runs, deps, (file, json) => parseWith(CodeFactoryRunSchema, json, (run) => ({ file, run }), file)),
    readDeadLetters(paths.deadLetters, deps),
  ]);
  return { name, dir, ...loaded, reports, runs, deadLetters };
}

function parseReport(file: string, json: unknown): ReportFile {
  return file.endsWith('-spec.json')
    ? parseWith(SpecReportSchema, json, (report) => ({ file, kind: 'spec', report }), file)
    : parseWith(AdaptReportSchema, json, (report) => ({ file, kind: 'adapt', report }), file);
}

function parseWith<S extends z.ZodType, T>(schema: S, json: unknown, wrap: (value: z.output<S>) => T, file: string): T | Failed {
  const result = schema.safeParse(json);
  return result.success ? wrap(result.data) : { file, error: z.prettifyError(result.error) };
}

// Newest first: by modification time, then by name, since report names start with their date.
const newestFirst = (a: { readonly name: string; readonly modifiedMs: number }, b: { readonly name: string; readonly modifiedMs: number }): number =>
  b.modifiedMs - a.modifiedMs || b.name.localeCompare(a.name);

async function readJsonFiles<T>(dir: string, deps: WebFileDeps, parse: (file: string, json: unknown) => T | Failed): Promise<readonly (T | Failed)[]> {
  const files = (await deps.listFiles(dir)).filter((entry) => !entry.isDirectory && entry.name.endsWith('.json')).toSorted(newestFirst);
  return Promise.all(
    files.map(async ({ name }) => {
      let json: unknown;
      try {
        json = JSON.parse(await deps.readFile(join(dir, name)));
      } catch (error) {
        return { file: name, error: `not JSON: ${errorReason(error)}` };
      }
      return parse(name, json);
    }),
  );
}

// Line by line, as replay reads them: one bad line is shown with its error, not hidden with the rest.
async function readDeadLetters(path: string, deps: WebFileDeps): Promise<readonly DeadLetterLine[]> {
  let text: string;
  try {
    text = await deps.readFile(path);
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
  return text.split(/\r?\n/).flatMap((content, index) => {
    if (content.trim() === '') return [];
    const line = index + 1;
    let json: unknown;
    try {
      json = JSON.parse(content);
    } catch (error) {
      return [{ line, error: `not JSON: ${errorReason(error)}` }];
    }
    const parsed = DeadLetterSchema.safeParse(json);
    return [parsed.success ? { line, deadLetter: parsed.data } : { line, error: z.prettifyError(parsed.error) }];
  });
}
