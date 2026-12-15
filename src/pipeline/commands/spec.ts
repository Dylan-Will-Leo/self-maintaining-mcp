import { join } from 'node:path';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { loadSpec, parseSpecSettings, phase1SpecAnalysers, renderSpecReport, runSpecAgent, type SpecAnalyser, type SpecContext } from '../../api/index.js';
import type { ToolLister } from '../../code-factory/index.js';
import { type AgentConfig, type DeadLetterSink, loadAgentConfig, type ModelRole, type ModelSettings, type SecretRules } from '../../shared/index.js';
import { type CommandDeps, defineCommand, EXIT } from '../command.js';
import { countByUrgency, DEFAULT_SETTINGS_PATH, DEFAULT_SPEC_SETTINGS_PATH, readRequired, writeReportFiles } from '../folder-files.js';
import { noModel } from '../no-model.js';
import { InvalidServerFolder } from '../invalid-server-folder.js';
import { newestSpecObservation, readObservations } from '../observations.js';
import { loadServerFolder, type ServerFolder, serverFolderPaths } from '../server-folder.js';
import { renderSpecSummary } from '../ui/spec-summary.js';
import { printResult } from '../ui/terminal.js';

const USAGE = 'Usage: self-maintaining-mcp spec --server <dir> [--changelog <file>] [--rules-only] [--settings <adapt.yaml>]';

export type SpecDeps = CommandDeps & {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly createToolLister: (command: readonly string[], rules: SecretRules) => ToolLister;
  readonly createModel: (config: AgentConfig, role: ModelRole, settings: Partial<ModelSettings>) => BaseChatModel;
  readonly createDeadLetterSink: (path: string) => DeadLetterSink;
};

export const spec = defineCommand({
  usage: USAGE,
  options: { server: { type: 'string' }, changelog: { type: 'string' }, 'rules-only': { type: 'boolean' }, settings: { type: 'string' } },
  required: ['server'],
  run: async ({ server, changelog, 'rules-only': rulesOnly = false, settings = DEFAULT_SETTINGS_PATH, json }, deps: SpecDeps) => {
    const folder = await loadServerFolder(server, { readFile: deps.readFile, defaults: await readRequired(settings, deps.readFile) });
    const specSettings = parseSpecSettings(await readRequired(DEFAULT_SPEC_SETTINGS_PATH, deps.readFile));
    const config = rulesOnly ? undefined : loadAgentConfig(deps.env);
    const model = config === undefined ? noModel() : deps.createModel(config, 'analyser', specSettings.model);
    const ctx = await loadContext(folder, changelog, deps);
    const analysers = phase1SpecAnalysers(specSettings).map((analyser): SpecAnalyser => (rulesOnly ? { ...analyser, modelStep: undefined } : analyser));
    const deadLetters = deps.createDeadLetterSink(serverFolderPaths(server).deadLetters);
    const report = await runSpecAgent(ctx, { settings: specSettings, analysers, clock: deps.clock, model, deadLetters });
    const reports = await writeReportFiles(server, `${report.generatedAt.slice(0, 10)}-spec`, report, renderSpecReport(report), deps);
    printResult(deps, json, {
      jsonLine: JSON.stringify({ reports, spec: report.spec, findings: countByUrgency(report.findings), skipped: report.skipped }),
      render: (options) => renderSpecSummary(report, { reportPath: reports.markdown }, options),
    });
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
    readObservations(serverFolderPaths(folder.dir).observationLog, deps.readFile),
    loadSpec(apiSnapshot),
    deps.createToolLister(folder.pipeline.tools.command, rules).listTools(folder.pipeline.repo),
    changelogPath === undefined ? undefined : readRequired(changelogPath, deps.readFile),
  ]);
  const after = await loadSpec(newestSpecObservation(observations, serverFolderPaths(folder.dir).observationLog).spec);
  return { server: folder.pipeline.server, before, after, observations, bindings, tools, ...(changelog === undefined ? {} : { changelog }) };
}

