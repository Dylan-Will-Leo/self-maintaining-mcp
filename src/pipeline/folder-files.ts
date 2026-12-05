import { join } from 'node:path';
import { errorReason, type Urgency, UrgencySchema } from '../shared/index.js';
import type { CommandDeps } from './command.js';
import { InvalidServerFolder } from './invalid-server-folder.js';
import { serverFolderPaths } from './server-folder.js';

export const DEFAULT_SETTINGS_PATH = 'config/adapt.yaml';

export const isMissing = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ENOENT';

// A file a command can't run without. The error names it, as missing or unreadable.
export async function readRequired(path: string, readFile: CommandDeps['readFile']): Promise<string> {
  try {
    return await readFile(path);
  } catch (error) {
    throw new InvalidServerFolder(path, isMissing(error) ? 'missing' : `could not be read: ${errorReason(error)}`, { cause: error });
  }
}

export type ReportPaths = { readonly json: string; readonly markdown: string };

export async function writeReportFiles(server: string, name: string, report: unknown, markdown: string, deps: CommandDeps): Promise<ReportPaths> {
  const base = join(serverFolderPaths(server).reports, name);
  const paths = { json: `${base}.json`, markdown: `${base}.md` };
  await deps.writeFile(paths.json, `${JSON.stringify(report, null, 2)}\n`);
  await deps.writeFile(paths.markdown, markdown);
  return paths;
}

export const countByUrgency = (findings: readonly { readonly urgency: Urgency }[]): Readonly<Record<Urgency, number>> =>
  Object.fromEntries(UrgencySchema.options.map((urgency) => [urgency, findings.filter((finding) => finding.urgency === urgency).length])) as Record<Urgency, number>;
