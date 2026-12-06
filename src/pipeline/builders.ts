import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import {
  createJsonlTraceSink,
  createSqliteWorkHistory,
  type Embedder,
  type GitHubClient,
  type GitHubClientDeps,
  type MemoryAgent,
  parseTraceLog,
  type Trace,
  type TraceSink,
  type WorkHistory,
} from '../code-factory/index.js';
import { type AgentConfig, InvalidAgentConfig, type ModelPrice, type ModelRole, type ModelSettings, modelPrice } from '../shared/index.js';
import type { CommandDeps } from './command.js';
import { isMissing } from './folder-files.js';
import { type ServerFolder, serverFolderPaths } from './server-folder.js';

// The factories src/bin.ts passes in, so tests can hand back fakes.
export type ModelFactory = (config: AgentConfig, role: ModelRole, settings?: Partial<ModelSettings>) => BaseChatModel;
export type EmbeddingsFactory = (config: AgentConfig) => Embedder;
export type GitHubClientFactory = (deps: GitHubClientDeps) => GitHubClient;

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

export const MEMORY_AGENTS: readonly MemoryAgent[] = Object.keys(AGENT_ROLES) as MemoryAgent[];

export const isMemoryAgent = (name: string): name is MemoryAgent => Object.hasOwn(AGENT_ROLES, name);

const byAgent = <T>(value: (role: AgentRole) => T): Record<MemoryAgent, T> =>
  Object.fromEntries(Object.entries(AGENT_ROLES).map(([agent, role]) => [agent, value(role)])) as Record<MemoryAgent, T>;

export type AgentModels = { readonly models: Readonly<Record<MemoryAgent, BaseChatModel>>; readonly prices: Readonly<Record<MemoryAgent, ModelPrice>> };

// Specialists share the coder model and its price.
export function agentModels(config: AgentConfig, createModel: ModelFactory): AgentModels {
  const roleModels = { coder: createModel(config, 'coder'), tester: createModel(config, 'tester'), reviewer: createModel(config, 'reviewer') };
  return { models: byAgent((role) => roleModels[role]), prices: byAgent((role) => modelPrice(config, role)) };
}

export function requireGitHubToken(config: AgentConfig, why: string): string {
  if (config.githubToken === undefined) throw new InvalidAgentConfig('GITHUB_TOKEN', `is not set: ${why}`);
  return config.githubToken;
}

export type TraceStore = {
  readonly traces: TraceSink;
  readonly history?: WorkHistory;
  readonly readTraces: () => Promise<Trace[]>;
  readonly close: () => void;
};

// traces.sqlite through the work history when an embedding model is set, else traces.jsonl. Every command picks the same one.
export function openTraceStore(folder: ServerFolder, config: AgentConfig, deps: { readonly readFile: CommandDeps['readFile']; readonly createEmbeddings: EmbeddingsFactory }): TraceStore {
  const paths = serverFolderPaths(folder.dir);
  if (config.models.embedding !== undefined) {
    const history = createSqliteWorkHistory({ path: paths.traces, embedder: deps.createEmbeddings(config), rules: folder.settings.analysers['secret-exposure'] });
    return { traces: history, history, readTraces: history.readTraces, close: history.close };
  }
  const readTraces = async (): Promise<Trace[]> => {
    try {
      return parseTraceLog(await deps.readFile(paths.traceLog));
    } catch (error) {
      if (isMissing(error)) return [];
      throw error;
    }
  };
  return { traces: createJsonlTraceSink(paths.traceLog), readTraces, close: () => undefined };
}
