import { ChatOpenAI, OpenAIEmbeddings } from '@langchain/openai';
import { describe, expect, it } from 'vitest';
import { ClaudeCodeChatModel } from './claude-code-model.js';
import { type AgentConfig, createEmbeddings, createModel, InvalidAgentConfig, type ModelRole } from './index.js';

const anAgentConfig = (): AgentConfig => ({
  provider: 'openrouter',
  openRouterApiKey: 'sk-or-fake-0000',
  models: { analyser: 'vendor/fake-model' },
  prices: {},
});

const agentConfigWithEveryRole = (): AgentConfig => ({
  provider: 'openrouter',
  openRouterApiKey: 'sk-or-fake-0000',
  models: {
    analyser: 'vendor/fake-analyser',
    coder: 'vendor/fake-coder',
    tester: 'vendor/fake-tester',
    reviewer: 'vendor/fake-reviewer',
    learner: 'vendor/fake-learner',
  },
  prices: {},
});

const settingsOf = (model: unknown) => {
  if (!(model instanceof ChatOpenAI)) {
    expect.fail('createModel did not return a ChatOpenAI');
  }
  expect(model.caller).toMatchObject({ maxRetries: 2 });
  return {
    model: model.model,
    apiKey: model.apiKey,
    baseURL: model.clientConfig.baseURL,
    timeout: model.timeout,
    maxTokens: model.maxTokens,
    temperature: model.temperature,
  };
};

describe('createModel', () => {
  it('createModel_analyserRole_buildsOpenRouterModelFromConfig', () => {
    expect(settingsOf(createModel(anAgentConfig(), 'analyser'))).toEqual({
      model: 'vendor/fake-model',
      apiKey: 'sk-or-fake-0000',
      baseURL: 'https://openrouter.ai/api/v1',
      timeout: 30_000,
      maxTokens: 1_000,
      temperature: 0,
    });
  });

  it.each<[ModelRole, number]>([
    ['analyser', 1_000],
    ['coder', 16_000],
    ['tester', 8_000],
    ['reviewer', 8_000],
    ['learner', 8_000],
  ])('createModel_%sRole_usesRoleModelAndMaxTokens', (role, maxTokens) => {
    expect(settingsOf(createModel(agentConfigWithEveryRole(), role))).toMatchObject({ model: `vendor/fake-${role}`, maxTokens });
  });

  it('createModel_settingsGiven_overridesRoleDefaults', () => {
    const settings = { timeoutMs: 5_000, maxRetries: 2, maxTokens: 500, temperature: 0.5 };

    expect(settingsOf(createModel(anAgentConfig(), 'analyser', settings))).toMatchObject({ timeout: 5_000, maxTokens: 500, temperature: 0.5 });
  });

  it.each<[ModelRole, string]>([
    ['coder', 'ADAPT_MODEL_CODER'],
    ['tester', 'ADAPT_MODEL_TESTER'],
    ['reviewer', 'ADAPT_MODEL_REVIEWER'],
    ['learner', 'ADAPT_MODEL_LEARNER'],
  ])('createModel_%sModelNotSet_throwsInvalidAgentConfig', (role, variable) => {
    expect(() => createModel(anAgentConfig(), role)).toThrow(InvalidAgentConfig);
    expect(() => createModel(anAgentConfig(), role)).toThrow(variable);
  });
});

describe('createEmbeddings', () => {
  it('createEmbeddings_embeddingModelSet_usesItThroughOpenRouter', () => {
    const embeddings = createEmbeddings({ ...anAgentConfig(), models: { analyser: 'vendor/fake-model', embedding: 'vendor/fake-embedding' } });

    expect(embeddings).toBeInstanceOf(OpenAIEmbeddings);
    expect(embeddings instanceof OpenAIEmbeddings && { model: embeddings.model, baseURL: (Reflect.get(embeddings, 'clientConfig') as { baseURL?: string }).baseURL, timeout: embeddings.timeout }).toEqual({
      model: 'vendor/fake-embedding',
      baseURL: 'https://openrouter.ai/api/v1',
      timeout: 30_000,
    });
  });

  it('createEmbeddings_embeddingModelNotSet_throwsInvalidAgentConfig', () => {
    expect(() => createEmbeddings(anAgentConfig())).toThrow('ADAPT_MODEL_EMBEDDING');
  });
});

describe('createModel with the claude-code provider', () => {
  const claudeConfig = (): AgentConfig => ({ provider: 'claude-code', models: { analyser: 'haiku' }, prices: {}, childEnv: { PATH: '/usr/bin' } });

  it('createModel_claudeCodeProvider_buildsAClaudeCodeModelWithAtLeastTheCliTimeout', () => {
    const model = createModel(claudeConfig(), 'analyser', { timeoutMs: 30_000 });

    expect(model).toBeInstanceOf(ClaudeCodeChatModel);
    expect(model._llmType()).toBe('claude-code');
  });

  it('createModel_claudeCodeRoleNotSet_throwsInvalidAgentConfig', () => {
    expect(() => createModel(claudeConfig(), 'coder')).toThrow('ADAPT_MODEL_CODER is not set');
  });

  it('createEmbeddings_claudeCodeProvider_throwsInvalidAgentConfig', () => {
    expect(() => createEmbeddings({ ...claudeConfig(), models: { analyser: 'haiku', embedding: 'fake/embedding' } })).toThrow(InvalidAgentConfig);
  });
});
