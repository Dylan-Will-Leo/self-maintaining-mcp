import { join } from 'node:path';
import {
  type ApiSpec,
  InvalidApiInput,
  loadSpec,
  type Observation,
  parseObservationLog,
  phase1SpecAnalysers,
  renderSpecReport,
  runSpecAgent,
  type SpecContext,
  type SpecObservation,
} from '../../api/index.js';
import type { ToolLister } from '../../code-factory/index.js';
import type { SecretRules } from '../../shared/index.js';
import { type CommandDeps, defineCommand, EXIT } from '../command.js';
import { countByUrgency, DEFAULT_SETTINGS_PATH, readRequired, writeReportFiles } from '../folder-files.js';
import { InvalidServerFolder } from '../invalid-server-folder.js';
import { loadServerFolder, type ServerFolder, serverFolderPaths } from '../server-folder.js';

const USAGE = 'Usage: self-maintaining-mcp spec --server <dir> [--changelog <file>] [--settings <adapt.yaml>]';

export type SpecDeps = CommandDeps & {
  readonly createToolLister: (command: readonly string[], rules: SecretRules) => ToolLister;
};

export const spec = defineCommand({
  usage: USAGE,
  options: { server: { type: 'string' }, changelog: { type: 'string' }, settings: { type: 'string' } },
  required: ['server'],
  run: async ({ server, changelog, settings = DEFAULT_SETTINGS_PATH }, deps: SpecDeps) => {
    const folder = await loadServerFolder(server, { readFile: deps.readFile, defaults: await readRequired(settings, deps.readFile) });
    const ctx = await loadContext(folder, changelog, deps);
    const report = await runSpecAgent(ctx, { analysers: phase1SpecAnalysers(), clock: deps.clock });
    const reports = await writeReportFiles(server, `${report.generatedAt.slice(0, 10)}-spec`, report, renderSpecReport(report), deps);
    deps.stdout(JSON.stringify({ reports, spec: report.spec, findings: countByUrgency(report.findings), skipped: report.skipped }));
    return EXIT.ok;
  },
});

async function loadContext(folder: ServerFolder, changelogPath: string | undefined, deps: SpecDeps): Promise<SpecContext> {
  const repoFile = (name: string) => join(folder.pipeline.repo, name);
  const { apiSnapshot, bindings } = folder.repo;
  if (apiSnapshot === undefined) throw new InvalidServerFolder(repoFile('api-snapshot.yaml'), 'missing');
  if (bindings === undefined) throw new InvalidServerFolder(repoFile('api-bindings.yaml'), 'missing');
  const rules = folder.settings.analysers['secret-exposure'];
  const [observations, before, tools, changelog] = await Promise.all([
    readObservations(serverFolderPaths(folder.dir).observationLog, deps),
    loadSpec(apiSnapshot),
    deps.createToolLister(folder.pipeline.tools.command, rules).listTools(folder.pipeline.repo),
    changelogPath === undefined ? undefined : readRequired(changelogPath, deps.readFile),
  ]);
  const after = await newestSpec(observations, serverFolderPaths(folder.dir).observationLog);
  return { server: folder.pipeline.server, before, after, observations, bindings, tools, ...(changelog === undefined ? {} : { changelog }) };
}

async function readObservations(path: string, deps: SpecDeps): Promise<Observation[]> {
  const text = await readRequired(path, deps.readFile);
  try {
    return parseObservationLog(text);
  } catch (error) {
    if (!(error instanceof InvalidApiInput)) throw error;
    throw new InvalidServerFolder(path, error.message, { cause: error });
  }
}

async function newestSpec(observations: readonly Observation[], logPath: string): Promise<ApiSpec> {
  const specs = observations.filter((o): o is SpecObservation => o.kind === 'spec');
  const newest = specs.reduce<SpecObservation | undefined>((best, o) => (best === undefined || Date.parse(o.collectedAt) > Date.parse(best.collectedAt) ? o : best), undefined);
  if (newest === undefined) throw new InvalidServerFolder(logPath, 'no spec observation: run collect or collect-spec first');
  return loadSpec(newest.spec);
}
