import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { ChatOpenAI } from '@langchain/openai';
import type { AdaptSettings } from './adapt-settings.js';
import type { AgentConfig } from './agent-config.js';

const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

export function createModel(config: AgentConfig, role: keyof AgentConfig['models'], settings: AdaptSettings['model']): BaseChatModel {
  return new ChatOpenAI({
    model: config.models[role],
    apiKey: config.openRouterApiKey,
    configuration: { baseURL: OPENROUTER_BASE_URL },
    timeout: settings.timeoutMs,
    maxRetries: settings.maxRetries,
    maxTokens: settings.maxTokens,
    temperature: settings.temperature,
  });
}
