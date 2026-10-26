import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { ChatOpenAI } from '@langchain/openai';
import { type AgentConfig, InvalidAgentConfig, type ModelRole, modelVariable } from './agent-config.js';

const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';
const TIMEOUT_MS = 30_000;
const MAX_RETRIES = 2;
const TEMPERATURE = 0;

const MODEL_LIMITS = {
  analyser: { maxTokens: 1_000 },
  orchestrator: { maxTokens: 4_000 },
  coder: { maxTokens: 16_000 },
  tester: { maxTokens: 8_000 },
  reviewer: { maxTokens: 8_000 },
} as const satisfies Record<ModelRole, { readonly maxTokens: number }>;

export function createModel(config: AgentConfig, role: ModelRole): BaseChatModel {
  const model = config.models[role];
  if (model === undefined) throw new InvalidAgentConfig(modelVariable(role));
  return new ChatOpenAI({
    model,
    apiKey: config.openRouterApiKey,
    configuration: { baseURL: OPENROUTER_BASE_URL },
    timeout: TIMEOUT_MS,
    maxRetries: MAX_RETRIES,
    maxTokens: MODEL_LIMITS[role].maxTokens,
    temperature: TEMPERATURE,
  });
}
