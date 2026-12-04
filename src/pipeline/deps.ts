import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import {
  type CodeFactoryReport,
  createFileMemoryStore,
  createGitClient,
  createJsonlTraceSink,
  createSqliteWorkHistory,
  type Embedder,
  type GitHubClient,
  type GitHubClientDeps,
  isSpecReport,
  type MemoryAgent,
  type Run,
  type RunBudget,
  type RunCodeFactoryDeps,
  type ToolLister,
} from '../code-factory/index.js';
import { type AdaptReport, createJsonlDeadLetterSink, type UsageEvent } from '../mcp/index.js';
import { type AgentConfig, type Clock, InvalidAgentConfig, loadAgentConfig, type ModelRole, type ModelSettings, modelPrice, type SecretRules } from '../shared/index.js';
import type { CommandDeps } from './command.js';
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
  readonly createModel: (config: AgentConfig, role: ModelRole, settings?: Partial<ModelSettings>) => BaseChatModel;
  readonly createEmbeddings: (config: AgentConfig) => Embedder;
  readonly createGitHubClient: (deps: GitHubClientDeps) => GitHubClient;
};

export type CodeFactoryOptions = { readonly reports: readonly CodeFactoryReport[]; readonly dryRun: boolean; readonly maxCostUsd?: number };

type AgentRole = Extract<ModelRole, 'coder' | 'tester' | 'reviewer'>;

const AGENT_ROLES: Readonly<Record<MemoryAgent, AgentRole>> = {
  tester: 'tester',
  reviewer: 'reviewer',
  'tool-design': 'coder',
  'tool-performance': 'coder',
  'access-control': 'coder',
  'security-hardening': 'coder',
  'api-compatibility': 'coder',
  'api-coverage': 'coder',
};

const byAgent = <T>(value: (role: AgentRole) => T): Record<MemoryAgent, T> =>
  Object.fromEntries(Object.entries(AGENT_ROLES).map(([agent, role]) => [agent, value(role)])) as Record<MemoryAgent, T>;

// A dry run never reads GITHUB_TOKEN; a real one needs it before anything starts.
function agentConfig(env: CodeFactoryDepsInput['env'], dryRun: boolean): { readonly config: AgentConfig; readonly githubToken?: string } {
  if (dryRun) return { config: loadAgentConfig({ ...env, GITHUB_TOKEN: undefined }) };
  const config = loadAgentConfig(env);
  if (config.githubToken === undefined) throw new InvalidAgentConfig('GITHUB_TOKEN', 'is not set: a run without --dry-run pushes and opens a pull request');
  return { config, githubToken: config.githubToken };
}

export async function createCodeFactoryDeps(folder: ServerFolder, options: CodeFactoryOptions, deps: CodeFactoryDepsInput): Promise<RunCodeFactoryDeps> {
  const { config, githubToken } = agentConfig(deps.env, options.dryRun);
  const paths = serverFolderPaths(folder.dir);
  const rules = folder.settings.analysers['secret-exposure'];
  const git = createGitClient(deps.run);
  const roleModels = { coder: deps.createModel(config, 'coder'), tester: deps.createModel(config, 'tester'), reviewer: deps.createModel(config, 'reviewer') };
  const history = config.models.embedding === undefined ? undefined : createSqliteWorkHistory({ path: paths.traces, embedder: deps.createEmbeddings(config), rules });
  const spec = options.reports.some(isSpecReport) ? newestSpecObservation(await readObservations(paths.observationLog, deps.readFile), paths.observationLog).spec : undefined;
  return {
    models: byAgent((role) => roleModels[role]),
    prices: byAgent((role) => modelPrice(config, role)),
    budget: runBudget(folder, options.maxCostUsd),
    run: deps.run,
    git: githubToken === undefined ? dryRunGit(git) : git,
    github: githubToken === undefined ? dryRunGitHub() : deps.createGitHubClient({ token: githubToken, fetch: deps.fetch, sleep: deps.sleep }),
    memory: createFileMemoryStore(deps.memoryDir),
    tools: deps.createToolLister(folder.pipeline.tools.command, rules),
    adapt: { settings: folder.settings, model: deps.createModel(config, 'analyser', folder.settings.model), events: await adaptEvents(folder, options.reports, deps) },
    ...(spec === undefined ? {} : { api: { spec } }),
    clock: deps.clock,
    deadLetters: createJsonlDeadLetterSink(paths.deadLetters),
    traces: history ?? createJsonlTraceSink(paths.traceLog),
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
async function adaptEvents(folder: ServerFolder, reports: readonly CodeFactoryReport[], deps: CodeFactoryDepsInput): Promise<UsageEvent[]> {
  const adaptReport = reports.find((report): report is AdaptReport => !isSpecReport(report));
  if (adaptReport === undefined) return [];
  return eventsInWindow(await readUsageLog(serverFolderPaths(folder.dir).usageLog, deps.readFile), adaptReport.window);
}
