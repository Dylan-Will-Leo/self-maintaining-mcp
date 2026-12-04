import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { Embeddings } from '@langchain/core/embeddings';
import { ChatOpenAI, OpenAIEmbeddings } from '@langchain/openai';
import { type AgentConfig, InvalidAgentConfig, type ModelRole, modelVariable } from './agent-config.js';
import { ClaudeCodeChatModel, type ClaudeRun, createClaudeRun } from './claude-code-model.js';

const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

export type ModelSettings = {
  readonly timeoutMs: number;
  readonly maxRetries: number;
  readonly maxTokens: number;
  readonly temperature: number;
};

const DEFAULTS = { timeoutMs: 30_000, maxRetries: 2, temperature: 0 } as const;

const MODEL_LIMITS = {
  analyser: { maxTokens: 1_000 },
  coder: { maxTokens: 16_000 },
  tester: { maxTokens: 8_000 },
  reviewer: { maxTokens: 8_000 },
  learner: { maxTokens: 8_000 },
} as const satisfies Record<ModelRole, { readonly maxTokens: number }>;

// A claude -p call starts a CLI before its request, so it gets longer than an HTTP call.
const CLAUDE_CODE_MIN_TIMEOUT_MS = 120_000;

// The one place a model is built: OpenRouter, or a headless Claude Code session per call. maxTokens and temperature
// don't reach Claude Code, which has no flags for them.
export function createModel(config: AgentConfig, role: ModelRole, settings: Partial<ModelSettings> = {}, run: ClaudeRun = createClaudeRun()): BaseChatModel {
  const model = config.models[role];
  if (model === undefined) throw new InvalidAgentConfig(modelVariable(role));
  const { timeoutMs, maxRetries, maxTokens, temperature } = { ...DEFAULTS, ...MODEL_LIMITS[role], ...settings };
  if (config.provider === 'claude-code') {
    return new ClaudeCodeChatModel({ model, timeoutMs: Math.max(timeoutMs, CLAUDE_CODE_MIN_TIMEOUT_MS), maxRetries, childEnv: config.childEnv, run });
  }
  return new ChatOpenAI({
    model,
    apiKey: config.openRouterApiKey,
    configuration: { baseURL: OPENROUTER_BASE_URL },
    timeout: timeoutMs,
    maxRetries,
    maxTokens,
    temperature,
  });
}

// OpenRouter serves embeddings at the same base URL, so the work history's search goes through it like every model.
export function createEmbeddings(config: AgentConfig, settings: Partial<Pick<ModelSettings, 'timeoutMs' | 'maxRetries'>> = {}): Embeddings {
  const model = config.models.embedding;
  if (model === undefined || config.provider !== 'openrouter') throw new InvalidAgentConfig(modelVariable('embedding'));
  const { timeoutMs, maxRetries } = { ...DEFAULTS, ...settings };
  return new OpenAIEmbeddings({ model, apiKey: config.openRouterApiKey, configuration: { baseURL: OPENROUTER_BASE_URL }, timeout: timeoutMs, maxRetries });
}
