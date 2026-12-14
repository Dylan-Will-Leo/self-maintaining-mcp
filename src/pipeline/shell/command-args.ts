import { join } from 'node:path';
import { serverFolderPaths } from '../server-folder.js';
import type { CommandCatalog } from './catalog.js';

export const LATEST = 'latest';

const REPORT_FILE = /^(\d{4}-\d{2}-\d{2})-(adapt|spec)(-replayed)?\.json$/;

type ReportFile = { readonly name: string; readonly day: string; readonly kind: string; readonly replayed: boolean };

function reportFile(name: string): ReportFile | undefined {
  const match = REPORT_FILE.exec(name);
  if (match?.[1] === undefined || match[2] === undefined) return undefined;
  return { name, day: match[1], kind: match[2], replayed: match[3] !== undefined };
}

// Newest day first. On the same day a replayed report wins: it holds the steps the first run dead-lettered.
const newerFirst = (a: ReportFile, b: ReportFile): number => b.day.localeCompare(a.day) || Number(b.replayed) - Number(a.replayed);

/** The JSON report files in a `reports/` folder, newest first. */
export const reportsNewestFirst = (names: readonly string[]): readonly string[] =>
  names.flatMap((name) => reportFile(name) ?? []).toSorted(newerFirst).map(({ name }) => name);

/** The newest JSON report of each kind, adapt then spec. */
export function latestReports(names: readonly string[]): readonly string[] {
  const reports = names.flatMap((name) => reportFile(name) ?? []).toSorted(newerFirst);
  return ['adapt', 'spec'].flatMap((kind) => reports.find((report) => report.kind === kind)?.name ?? []);
}

const SERVER_FLAG = '--server';

/** The server folder a command line runs on: its own `--server`, else the shell's. */
export function serverFor(argv: readonly string[], server: string | undefined): string | undefined {
  const index = argv.findIndex((arg) => arg === SERVER_FLAG || arg.startsWith(`${SERVER_FLAG}=`));
  if (index === -1) return server;
  const arg = argv[index] ?? '';
  return arg === SERVER_FLAG ? argv[index + 1] : arg.slice(SERVER_FLAG.length + 1);
}

export const asksForLatest = (argv: readonly string[]): boolean => argv.some((arg, i) => arg === `--report=${LATEST}` || (arg === LATEST && argv[i - 1] === '--report'));

export type PrepareContext = {
  readonly catalog: CommandCatalog;
  readonly server?: string;
  readonly reportFiles: readonly string[];  // the names in the server folder's reports/, read only when the line asks for latest
};

export type Prepared = { readonly argv: readonly string[] } | { readonly error: string };

function expandLatest(argv: readonly string[], server: string | undefined, reportFiles: readonly string[]): Prepared {
  if (!asksForLatest(argv)) return { argv };
  if (server === undefined) return { error: `--report ${LATEST} needs a server folder: /server <dir>` };
  const dir = serverFolderPaths(server).reports;
  const latest = latestReports(reportFiles);
  if (latest.length === 0) return { error: `no reports in ${dir}: run adapt or spec first` };
  const flags = latest.flatMap((name) => ['--report', join(dir, name)]);
  const expanded = argv.flatMap((arg, i) => {
    if (arg === `--report=${LATEST}`) return flags;
    if (arg === '--report' && argv[i + 1] === LATEST) return [];
    if (arg === LATEST && argv[i - 1] === '--report') return flags;
    return [arg];
  });
  return { argv: expanded };
}

/** The command line the shell runs: `--report latest` resolved and the shell's server folder added where the command takes one. */
export function prepareArgv(argv: readonly string[], { catalog, server, reportFiles }: PrepareContext): Prepared {
  const [name] = argv;
  const info = name === undefined ? undefined : catalog[name];
  if (info === undefined) return { argv };
  const target = serverFor(argv, server);
  const expanded = expandLatest(argv, target, reportFiles);
  if ('error' in expanded) return expanded;
  const needsServer = 'server' in info.options && serverFor(argv, undefined) === undefined && server !== undefined;
  return { argv: needsServer ? [...expanded.argv, SERVER_FLAG, server] : expanded.argv };
}
