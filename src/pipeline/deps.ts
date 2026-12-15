import { parseSpecSettings } from '../api/index.js';
import {
  type CodeFactoryReport,
  createFileMemoryStore,
  createGitClient,
  isSpecReport,
  type Run,
  type RunBudget,
  type RunCodeFactoryDeps,
  type ToolLister,
} from '../code-factory/index.js';
import { type AdaptReport, createJsonlDeadLetterSink, type UsageEvent } from '../mcp/index.js';
import { type AgentConfig, type Clock, loadAgentConfig, type SecretRules } from '../shared/index.js';
import { agentModels, type EmbeddingsFactory, type GitHubClientFactory, type ModelFactory, openTraceStore, requireGitHubToken } from './builders.js';
import type { CommandDeps } from './command.js';
import { DEFAULT_SPEC_SETTINGS_PATH, readRequired } from './folder-files.js';
import { dryRunGit, dryRunGitHub } from './dry-run.js';
import { newestSpecObservation, readObservations } from './observations.js';
import { type ServerFolder, serverFolderPaths } from './server-folder.js';
import { eventsInWindow, readUsageLog } from './usage-log.js';

export type CodeFactoryDepsInput = {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly run: Run;
  readonly fetch: typeof fetch;
  readonly clock: Clock;
  readonly sleep: (ms: number) => Promise<void>;
  readonly readFile: CommandDeps['readFile'];
  readonly memoryDir: string;  // this repo's memory/
  readonly createToolLister: (command: readonly string[], rules: SecretRules) => ToolLister;
  readonly createModel: ModelFactory;
  readonly createEmbeddings: EmbeddingsFactory;
  readonly createGitHubClient: GitHubClientFactory;
};

// window and needsSpec: for a revise, which has no reports. window defaults to the adapt report's, needsSpec to having a spec report.
export type CodeFactoryOptions = {
  readonly reports: readonly CodeFactoryReport[];
  readonly dryRun: boolean;
  readonly maxCostUsd?: number;
  readonly window?: AdaptReport['window'];
  readonly needsSpec?: boolean;
};

// A dry run never reads GITHUB_TOKEN; a real one needs it before anything starts.
function agentConfig(env: CodeFactoryDepsInput['env'], dryRun: boolean): { readonly config: AgentConfig; readonly githubToken?: string } {
  if (dryRun) return { config: loadAgentConfig({ ...env, GITHUB_TOKEN: undefined }) };
  const config = loadAgentConfig(env);
  return { config, githubToken: requireGitHubToken(config, 'a run without --dry-run pushes and opens a pull request') };
}

export async function createCodeFactoryDeps(folder: ServerFolder, options: CodeFactoryOptions, deps: CodeFactoryDepsInput): Promise<RunCodeFactoryDeps> {
  const { config, githubToken } = agentConfig(deps.env, options.dryRun);
  const paths = serverFolderPaths(folder.dir);
  const rules = folder.settings.analysers['secret-exposure'];
  const git = createGitClient(deps.run);
  const { models, prices } = agentModels(config, deps.createModel);
  const { traces, history } = openTraceStore(folder, config, deps);
  const spec = (options.needsSpec ?? options.reports.some(isSpecReport)) ? newestSpecObservation(await readObservations(paths.observationLog, deps.readFile), paths.observationLog).spec : undefined;
  return {
    models,
    prices,
    budget: runBudget(folder, options.maxCostUsd),
    run: deps.run,
    git: githubToken === undefined ? dryRunGit(git) : git,
    github: githubToken === undefined ? dryRunGitHub() : deps.createGitHubClient({ token: githubToken, fetch: deps.fetch, sleep: deps.sleep }),
    memory: createFileMemoryStore(deps.memoryDir),
    tools: deps.createToolLister(folder.pipeline.tools.command, rules),
    adapt: { settings: folder.settings, model: deps.createModel(config, 'analyser', folder.settings.model), events: await adaptEvents(folder, options, deps) },
    ...(spec === undefined ? {} : { api: { spec, settings: parseSpecSettings(await readRequired(DEFAULT_SPEC_SETTINGS_PATH, deps.readFile)) } }),
    clock: deps.clock,
    deadLetters: createJsonlDeadLetterSink(paths.deadLetters),
    traces,
    ...(history === undefined ? {} : { history }),
  };
}

// pipeline.yaml budget, then --max-cost. Unset keys are left out, so DEFAULT_RUN_BUDGET fills them.
function runBudget(folder: ServerFolder, maxCostOverride: number | undefined): Partial<RunBudget> {
  const { maxWorkItems, maxReviewRounds, maxCostUsd: configuredCost } = folder.pipeline.budget ?? {};
  const maxCostUsd = maxCostOverride ?? configuredCost;
  return {
    ...(maxWorkItems === undefined ? {} : { maxWorkItems }),
    ...(maxReviewRounds === undefined ? {} : { maxReviewRounds }),
    ...(maxCostUsd === undefined ? {} : { maxCostUsd }),
  };
}

// The events the adapt report was built from, so a rerun sees the same usage. A run with only spec reports needs none.
async function adaptEvents(folder: ServerFolder, options: CodeFactoryOptions, deps: CodeFactoryDepsInput): Promise<UsageEvent[]> {
  const window = options.window ?? options.reports.find((report): report is AdaptReport => !isSpecReport(report))?.window;
  if (window === undefined) return [];
  return eventsInWindow(await readUsageLog(serverFolderPaths(folder.dir).usageLog, deps.readFile), window);
}
