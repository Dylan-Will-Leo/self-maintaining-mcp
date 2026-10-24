import { describe, expect, it } from 'vitest';
import { InvalidAgentConfig, loadAgentConfig } from './agent-config.js';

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
