import { join } from 'node:path';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { ToolLister } from '../../code-factory/index.js';
import {
  type AdaptContext,
  type AdaptReport,
  type AdaptSettings,
  type Analyser,
  type DeadLetterSink,
  defaultAnalysers,
  InvalidAdaptInput,
  loadAgentConfig,
  parseUsageLog,
  renderReport,
  runAdapt,
  type UsageEvent,
} from '../../mcp/index.js';
import { type AgentConfig, errorReason, type ModelRole, type ModelSettings, type SecretRules, UrgencySchema } from '../../shared/index.js';
import { type CommandDeps, defineCommand, EXIT } from '../command.js';
import { InvalidServerFolder } from '../invalid-server-folder.js';
import { noModel } from '../no-model.js';
import { loadServerFolder, type ServerFolder, serverFolderPaths } from '../server-folder.js';
import { readSourceFiles, type SourceFileDeps } from '../source-files.js';

const USAGE = 'Usage: self-maintaining-mcp adapt --server <dir> [--since <iso>] [--until <iso>] [--rules-only] [--settings <adapt.yaml>]';
const DEFAULT_SETTINGS_PATH = 'config/adapt.yaml';
const DAY_MS = 24 * 60 * 60 * 1000;

export type AdaptDeps = CommandDeps &
  SourceFileDeps & {
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly createToolLister: (command: readonly string[], rules: SecretRules) => ToolLister;
    readonly createModel: (config: AgentConfig, role: ModelRole, settings: Partial<ModelSettings>) => BaseChatModel;
    readonly createDeadLetterSink: (path: string) => DeadLetterSink;
  };

type Window = AdaptContext['window'];

// from inclusive, to exclusive, so back-to-back windows never count an event twice.
export const eventsInWindow = (events: readonly UsageEvent[], { from, to }: Window): UsageEvent[] =>
  events.filter((event) => {
    const ts = Date.parse(event.ts);
    return ts >= Date.parse(from) && ts < Date.parse(to);
  });

export const adapt = defineCommand({
  usage: USAGE,
  options: { server: { type: 'string' }, since: { type: 'string' }, until: { type: 'string' }, 'rules-only': { type: 'boolean' }, settings: { type: 'string' } },
  required: ['server'],
  run: async ({ server, since, until, 'rules-only': rulesOnly = false, settings: settingsPath = DEFAULT_SETTINGS_PATH }, deps: AdaptDeps) => {
    const folder = await loadServerFolder(server, { readFile: deps.readFile, defaults: await readSettings(settingsPath, deps) });
    const window = parseWindow(since, until, deps.clock(), folder.settings);
    if (window === undefined) {
      deps.stderr(USAGE);
      return EXIT.usage;
    }
    const model = rulesOnly ? noModel() : deps.createModel(loadAgentConfig(deps.env), 'analyser', folder.settings.model);
    const ctx = await loadContext(folder, window, deps);
    const deadLetters = deps.createDeadLetterSink(serverFolderPaths(server).deadLetters);
    const report = await runAdapt(ctx, { settings: folder.settings, analysers: analysersFor(folder.settings, rulesOnly), clock: deps.clock, model, deadLetters });
    deps.stdout(JSON.stringify(await writeReport(server, report, deps)));
    return report.deadLetters.length > 0 ? EXIT.failed : EXIT.ok;
  },
});

async function readSettings(path: string, deps: AdaptDeps): Promise<string> {
  try {
    return await deps.readFile(path);
  } catch (error) {
    throw new InvalidServerFolder(path, `could not be read: ${errorReason(error)}`, { cause: error });
  }
}

// --until defaults to now and --since to the unused-tools confident window before it, so a default run is never a short window.
function parseWindow(since: string | undefined, until: string | undefined, now: Date, settings: AdaptSettings): Window | undefined {
  const to = until === undefined ? now.getTime() : Date.parse(until);
  const from = since === undefined ? to - settings.analysers['unused-tools'].confidentWindowDays * DAY_MS : Date.parse(since);
  if (Number.isNaN(to) || Number.isNaN(from)) return undefined;
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
}

async function loadContext(folder: ServerFolder, window: Window, deps: AdaptDeps): Promise<AdaptContext> {
  const rules = folder.settings.analysers['secret-exposure'];
  const [events, tools, source] = await Promise.all([
    readUsageLog(serverFolderPaths(folder.dir).usageLog, deps),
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
  };
}

async function readUsageLog(path: string, deps: AdaptDeps): Promise<UsageEvent[]> {
  let text: string;
  try {
    text = await deps.readFile(path);
  } catch (error) {
    throw new InvalidServerFolder(path, isMissing(error) ? 'missing' : `could not be read: ${errorReason(error)}`, { cause: error });
  }
  try {
    return parseUsageLog(text);
  } catch (error) {
    if (!(error instanceof InvalidAdaptInput)) throw error;
    throw new InvalidServerFolder(path, error.message, { cause: error });
  }
}

const analysersFor = (settings: AdaptSettings, rulesOnly: boolean): Analyser[] =>
  defaultAnalysers(settings).map((analyser) => (rulesOnly ? { ...analyser, modelStep: undefined } : analyser));

async function writeReport(server: string, report: AdaptReport, deps: AdaptDeps) {
  const base = join(serverFolderPaths(server).reports, `${report.window.to.slice(0, 10)}-adapt`);
  const reports = { json: `${base}.json`, markdown: `${base}.md` };
  await deps.writeFile(reports.json, `${JSON.stringify(report, null, 2)}\n`);
  await deps.writeFile(reports.markdown, renderReport(report));
  const findings = Object.fromEntries(UrgencySchema.options.map((urgency) => [urgency, report.findings.filter((f) => f.urgency === urgency).length]));
  return { reports, findings, skipped: report.skipped, deadLetters: report.deadLetters };
}

const isMissing = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ENOENT';
