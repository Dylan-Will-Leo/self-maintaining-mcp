import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { ChatOpenAI } from '@langchain/openai';
import type { AgentConfig } from './agent-config.js';

const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';
const TIMEOUT_MS = 30_000;
const MAX_RETRIES = 2;
const MAX_TOKENS = 1_000;
const TEMPERATURE = 0;

export function createModel(config: AgentConfig, role: keyof AgentConfig['models']): BaseChatModel {
  return new ChatOpenAI({
    model: config.models[role],
    apiKey: config.openRouterApiKey,
    configuration: { baseURL: OPENROUTER_BASE_URL },
    timeout: TIMEOUT_MS,
    maxRetries: MAX_RETRIES,
    maxTokens: MAX_TOKENS,
    temperature: TEMPERATURE,
  });
}
