import { describe, expect, it } from 'vitest';
import { InvalidAgentConfig, loadAgentConfig, modelPrice } from './index.js';

const anEnv = (): Record<string, string | undefined> => ({
  OPENROUTER_API_KEY: 'sk-or-fake-0000',
  ADAPT_MODEL_ANALYSER: 'vendor/fake-model',
});

describe('loadAgentConfig', () => {
  it('loadAgentConfig_bothVariablesSet_returnsConfig', () => {
    expect(loadAgentConfig(anEnv())).toEqual({
      openRouterApiKey: 'sk-or-fake-0000',
      models: { analyser: 'vendor/fake-model' },
      prices: {},
    });
  });

  it('loadAgentConfig_pricesSet_returnsPricePerModel', () => {
    const env = { ...anEnv(), ADAPT_MODEL_PRICES: '{"vendor/fake-model":{"input":3,"output":15}}' };

    expect(loadAgentConfig(env).prices).toEqual({ 'vendor/fake-model': { input: 3, output: 15 } });
  });

  it.each([
    ['NotJson', '{vendor/fake-model'],
    ['NegativePrice', '{"vendor/fake-model":{"input":-1,"output":15}}'],
    ['MissingOutput', '{"vendor/fake-model":{"input":3}}'],
  ])('loadAgentConfig_prices%s_throwsInvalidAgentConfigNamingVariable', (_, prices) => {
    const env = { ...anEnv(), ADAPT_MODEL_PRICES: prices };

    expect(() => loadAgentConfig(env)).toThrow(InvalidAgentConfig);
    expect(() => loadAgentConfig(env)).toThrow('ADAPT_MODEL_PRICES');
  });

  it('loadAgentConfig_roleVariablesSet_returnsEveryRoleModel', () => {
    const env = {
      ...anEnv(),
      ADAPT_MODEL_CODER: 'vendor/fake-coder',
      ADAPT_MODEL_TESTER: 'vendor/fake-tester',
      ADAPT_MODEL_REVIEWER: 'vendor/fake-reviewer',
      ADAPT_MODEL_LEARNER: 'vendor/fake-learner',
      ADAPT_MODEL_EMBEDDING: 'vendor/fake-embedding',
    };

    expect(loadAgentConfig(env).models).toEqual({
      analyser: 'vendor/fake-model',
      coder: 'vendor/fake-coder',
      tester: 'vendor/fake-tester',
      reviewer: 'vendor/fake-reviewer',
      learner: 'vendor/fake-learner',
      embedding: 'vendor/fake-embedding',
    });
  });

  it('loadAgentConfig_githubTokenSet_returnsIt', () => {
    expect(loadAgentConfig({ ...anEnv(), GITHUB_TOKEN: 'fake-github-token-0000' }).githubToken).toBe('fake-github-token-0000');
  });

  it.each([
    ['Missing', undefined],
    ['Empty', ''],
  ])('loadAgentConfig_githubToken%s_leavesItUnset', (_, token) => {
    expect(loadAgentConfig({ ...anEnv(), GITHUB_TOKEN: token })).not.toHaveProperty('githubToken');
  });

  it('loadAgentConfig_orchestratorVariableSet_ignoresIt', () => {
    expect(loadAgentConfig({ ...anEnv(), ADAPT_MODEL_ORCHESTRATOR: 'vendor/fake-orchestrator' }).models).toEqual({ analyser: 'vendor/fake-model' });
  });

  it('loadAgentConfig_roleVariableEmpty_leavesRoleUnset', () => {
    expect(loadAgentConfig({ ...anEnv(), ADAPT_MODEL_CODER: '' }).models).toEqual({ analyser: 'vendor/fake-model' });
  });

  it.each(['OPENROUTER_API_KEY', 'ADAPT_MODEL_ANALYSER'])('loadAgentConfig_%sMissing_throwsInvalidAgentConfig', (variable) => {
    const env = { ...anEnv(), [variable]: undefined };

    expect(() => loadAgentConfig(env)).toThrow(InvalidAgentConfig);
    expect(() => loadAgentConfig(env)).toThrow(variable);
  });

  it.each(['OPENROUTER_API_KEY', 'ADAPT_MODEL_ANALYSER'])('loadAgentConfig_%sEmpty_throwsInvalidAgentConfig', (variable) => {
    const env = { ...anEnv(), [variable]: '' };

    expect(() => loadAgentConfig(env)).toThrow(InvalidAgentConfig);
    expect(() => loadAgentConfig(env)).toThrow(variable);
  });
});

describe('modelPrice', () => {
  it('modelPrice_pricedRole_returnsItsModelsPrice', () => {
    const config = loadAgentConfig({ ...anEnv(), ADAPT_MODEL_PRICES: '{"vendor/fake-model":{"input":3,"output":15}}' });

    expect(modelPrice(config, 'analyser')).toEqual({ input: 3, output: 15 });
  });

  it('modelPrice_unpricedModel_throwsInvalidAgentConfigNamingModel', () => {
    const config = loadAgentConfig(anEnv());

    expect(() => modelPrice(config, 'analyser')).toThrow(InvalidAgentConfig);
    expect(() => modelPrice(config, 'analyser')).toThrow('ADAPT_MODEL_PRICES has no price for vendor/fake-model');
  });

  it('modelPrice_roleNotSet_throwsInvalidAgentConfigNamingRoleVariable', () => {
    expect(() => modelPrice(loadAgentConfig(anEnv()), 'coder')).toThrow('ADAPT_MODEL_CODER is not set');
  });
});
