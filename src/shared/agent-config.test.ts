import { describe, expect, it } from 'vitest';
import { InvalidAgentConfig, loadAgentConfig } from './index.js';

const anEnv = (): Record<string, string | undefined> => ({
  OPENROUTER_API_KEY: 'sk-or-fake-0000',
  ADAPT_MODEL_ANALYSER: 'vendor/fake-model',
});

describe('loadAgentConfig', () => {
  it('loadAgentConfig_bothVariablesSet_returnsConfig', () => {
    expect(loadAgentConfig(anEnv())).toEqual({
      openRouterApiKey: 'sk-or-fake-0000',
      models: { analyser: 'vendor/fake-model' },
    });
  });

  it('loadAgentConfig_roleVariablesSet_returnsEveryRoleModel', () => {
    const env = {
      ...anEnv(),
      ADAPT_MODEL_CODER: 'vendor/fake-coder',
      ADAPT_MODEL_TESTER: 'vendor/fake-tester',
      ADAPT_MODEL_REVIEWER: 'vendor/fake-reviewer',
    };

    expect(loadAgentConfig(env).models).toEqual({
      analyser: 'vendor/fake-model',
      coder: 'vendor/fake-coder',
      tester: 'vendor/fake-tester',
      reviewer: 'vendor/fake-reviewer',
    });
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
