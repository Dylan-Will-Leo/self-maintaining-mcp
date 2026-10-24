import { ChatOpenAI } from '@langchain/openai';
import { describe, expect, it } from 'vitest';
import type { AgentConfig } from './agent-config.js';
import { createModel } from './model.js';

const anAgentConfig = (): AgentConfig => ({
  openRouterApiKey: 'sk-or-fake-0000',
  models: { analyser: 'vendor/fake-model' },
});

describe('createModel', () => {
  it('createModel_analyserRole_buildsOpenRouterModelFromConfig', () => {
    const model = createModel(anAgentConfig(), 'analyser');

    if (!(model instanceof ChatOpenAI)) {
      expect.fail('createModel did not return a ChatOpenAI');
    }
    expect({
      model: model.model,
      apiKey: model.apiKey,
      baseURL: model.clientConfig.baseURL,
      timeout: model.timeout,
      maxTokens: model.maxTokens,
      temperature: model.temperature,
    }).toEqual({
      model: 'vendor/fake-model',
      apiKey: 'sk-or-fake-0000',
      baseURL: 'https://openrouter.ai/api/v1',
      timeout: 30_000,
      maxTokens: 1_000,
      temperature: 0,
    });
    expect(model.caller).toMatchObject({ maxRetries: 2 });
  });
});
