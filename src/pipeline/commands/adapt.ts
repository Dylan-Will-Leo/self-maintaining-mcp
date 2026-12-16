import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { ToolLister } from '../../code-factory/index.js';
import {
  type AdaptContext,
  type AdaptReport,
  type AdaptSettings,
  type Analyser,
  type DeadLetterSink,
  defaultAnalysers,
  loadAgentConfig,
  renderReport,
  runAdapt,
} from '../../mcp/index.js';
import type { AgentConfig, ModelPrice, ModelRole, ModelSettings, SecretRules } from '../../shared/index.js';
import { type CommandDeps, defineCommand, EXIT } from '../command.js';
import { countByUrgency, DEFAULT_SETTINGS_PATH, readRequired, writeReportFiles } from '../folder-files.js';
import { noModel } from '../no-model.js';
import { loadServerFolder, type ServerFolder, serverFolderPaths } from '../server-folder.js';
import { readSourceFiles, type SourceFileDeps } from '../source-files.js';
import { renderAdaptSummary } from '../ui/adapt-summary.js';
import { printResult } from '../ui/terminal.js';
import { eventsInWindow, readUsageLog } from '../usage-log.js';

const USAGE = 'Usage: self-maintaining-mcp adapt --server <dir> [--since <iso>] [--until <iso>] [--rules-only] [--settings <adapt.yaml>]';
const DAY_MS = 24 * 60 * 60 * 1000;

export type AdaptDeps = CommandDeps &
  SourceFileDeps & {
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly createToolLister: (command: readonly string[], rules: SecretRules) => ToolLister;
    readonly createModel: (config: AgentConfig, role: ModelRole, settings: Partial<ModelSettings>) => BaseChatModel;
    readonly createDeadLetterSink: (path: string) => DeadLetterSink;
  };

type Window = AdaptContext['window'];

export const adapt = defineCommand({
  summary: 'Find problems in the MCP server from its usage log, tools, config and source',
  usage: USAGE,
  options: { server: { type: 'string' }, since: { type: 'string' }, until: { type: 'string' }, 'rules-only': { type: 'boolean' }, settings: { type: 'string' } },
  required: ['server'],
  run: async ({ server, since, until, 'rules-only': rulesOnly = false, settings: settingsPath = DEFAULT_SETTINGS_PATH, json }, deps: AdaptDeps) => {
    const folder = await loadServerFolder(server, { readFile: deps.readFile, defaults: await readRequired(settingsPath, deps.readFile) });
    const window = parseWindow(since, until, deps.clock(), folder.settings);
    if (window === undefined) {
      deps.stderr(USAGE);
      return EXIT.usage;
    }
    const config = rulesOnly ? undefined : loadAgentConfig(deps.env);
    const model = config === undefined ? noModel() : deps.createModel(config, 'analyser', folder.settings.model);
    const price = config === undefined ? undefined : analyserPrice(config);
    const ctx = await loadAdaptContext(folder, window, deps);
    const deadLetters = deps.createDeadLetterSink(serverFolderPaths(server).deadLetters);
    const report = await runAdapt(ctx, { settings: folder.settings, analysers: analysersFor(folder.settings, rulesOnly), clock: deps.clock, model, ...(price === undefined ? {} : { price }), deadLetters });
    const written = await writeReport(server, report, deps);
    printResult(deps, json, {
      jsonLine: JSON.stringify(written),
      render: (options) => renderAdaptSummary(report, { command: 'adapt', rulesOnly, reportPath: written.reports.markdown }, options),
    });
    return report.deadLetters.length > 0 ? EXIT.failed : EXIT.ok;
  },
});

// Unlike the code factory, adapt has no budget to enforce, so a model without a price runs and the report says it is unpriced.
export const analyserPrice = (config: AgentConfig): ModelPrice | undefined => config.prices[config.models.analyser];

// --until defaults to now and --since to the unused-tools confident window before it, so a default run is never a short window.
function parseWindow(since: string | undefined, until: string | undefined, now: Date, settings: AdaptSettings): Window | undefined {
  const to = until === undefined ? now.getTime() : Date.parse(until);
  const from = since === undefined ? to - settings.analysers['unused-tools'].confidentWindowDays * DAY_MS : Date.parse(since);
  if (Number.isNaN(to) || Number.isNaN(from)) return undefined;
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
}

export async function loadAdaptContext(folder: ServerFolder, window: Window, deps: AdaptDeps): Promise<AdaptContext> {
  const rules = folder.settings.analysers['secret-exposure'];
  const [events, tools, source] = await Promise.all([
    readUsageLog(serverFolderPaths(folder.dir).usageLog, deps.readFile),
    deps.createToolLister(folder.pipeline.tools.command, rules).listTools(folder.pipeline.repo),
    readSourceFiles(folder.pipeline.repo, folder.pipeline.source, deps),
  ]);
  const { config, permissions, toolSnapshot } = folder.repo;
  return {
    window,
    tools,
    config,
    permissions,
    events: eventsInWindow(events, window),
    source,
    ...(toolSnapshot === undefined ? {} : { toolSnapshot }),
    ...(folder.neighbours === undefined ? {} : { neighbours: folder.neighbours }),
  };
}

const analysersFor = (settings: AdaptSettings, rulesOnly: boolean): Analyser[] =>
  defaultAnalysers(settings).map((analyser) => (rulesOnly ? { ...analyser, modelStep: undefined } : analyser));

async function writeReport(server: string, report: AdaptReport, deps: AdaptDeps) {
  const reports = await writeReportFiles(server, `${report.window.to.slice(0, 10)}-adapt`, report, renderReport(report), deps);
  return { reports, findings: countByUrgency(report.findings), skipped: report.skipped, deadLetters: report.deadLetters };
}
