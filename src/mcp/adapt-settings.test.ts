import { describe, expect, it } from 'vitest';
import { readAdaptSettingsDefaults } from '../../test/fixtures.js';
import { parseAdaptSettings } from './adapt-settings.js';
import { InvalidAdaptInput } from './invalid-adapt-input.js';

const defaultsText = await readAdaptSettingsDefaults();
const defaults = parseAdaptSettings(defaultsText);

describe('parseAdaptSettings', () => {
  it('parseAdaptSettings_defaultsOnly_holdsCurrentThresholds', () => {
    expect(defaults.analysers['overused-tools']).toEqual({ enabled: true, minCalls: 50, share: 0.75, repeatRate: 0.2, urgency: 'medium', confidence: 0.8 });
    expect(defaults.model).toEqual({ timeoutMs: 30_000, maxRetries: 2, maxTokens: 1_000, temperature: 0, findingConfidence: 0.7 });
    expect(defaults.report).toEqual({ deadLetterOutputChars: 4_000, quotedSpanChars: 80 });
  });

  it('parseAdaptSettings_overrideOneThreshold_keepsOtherDefaults', () => {
    const settings = parseAdaptSettings(defaultsText, 'analysers:\n  overused-tools:\n    minCalls: 10\n');

    expect(settings).toEqual({
      ...defaults,
      analysers: { ...defaults.analysers, 'overused-tools': { ...defaults.analysers['overused-tools'], minCalls: 10 } },
    });
  });

  it('parseAdaptSettings_emptyOverride_returnsDefaults', () => {
    expect(parseAdaptSettings(defaultsText, '')).toEqual(defaults);
  });

  it('parseAdaptSettings_overrideList_replacesIt', () => {
    const settings = parseAdaptSettings(defaultsText, 'analysers:\n  tool-schema:\n    readVerbs: [get_]\n');

    expect(settings.analysers['tool-schema'].readVerbs).toEqual(['get_']);
  });

  it('parseAdaptSettings_overrideAddsKeyShape_keepsBuiltInKeyShapes', () => {
    const settings = parseAdaptSettings(defaultsText, 'analysers:\n  secret-exposure:\n    keyShapes:\n      - { prefix: xoxb-, label: a Slack bot token }\n');

    expect(settings.analysers['secret-exposure'].keyShapes).toEqual([
      ...defaults.analysers['secret-exposure'].keyShapes,
      { prefix: 'xoxb-', label: 'a Slack bot token' },
    ]);
  });

  it.each([
    ['secret-exposure', 'keyShapes'],
    ['secret-exposure', 'secretNames'],
    ['prompt-injection', 'rules'],
    ['input-injection', 'sinks'],
    ['transport-exposure', 'allInterfaces'],
  ] as const)('parseAdaptSettings_emptySecurityList_keepsBuiltIns %s.%s', (analyser, list) => {
    const settings = parseAdaptSettings(defaultsText, `analysers:\n  ${analyser}:\n    ${list}: []\n`);

    expect(settings.analysers[analyser]).toEqual(defaults.analysers[analyser]);
  });

  it('parseAdaptSettings_enabledFalse_disablesOnlyThatAnalyser', () => {
    const settings = parseAdaptSettings(defaultsText, 'analysers:\n  secret-exposure:\n    enabled: false\n');

    expect(settings.analysers['secret-exposure'].enabled).toBe(false);
    expect(settings.analysers['prompt-injection'].enabled).toBe(true);
  });

  it.each([
    ['an unknown key', 'analysers:\n  overused-tools:\n    minCals: 10\n', 'Unrecognized key: "minCals"\n  → at analysers["overused-tools"]'],
    ['an unknown analyser', 'analysers:\n  tool-shadowing:\n    enabled: false\n', 'Unrecognized key: "tool-shadowing"\n  → at analysers'],
    ['a rate over 1', 'analysers:\n  overused-tools:\n    share: 1.5\n', 'at analysers["overused-tools"].share'],
    ['a count that is not positive', 'analysers:\n  tool-performance:\n    minCalls: 0\n', 'at analysers["tool-performance"].minCalls'],
    ['an unknown urgency', 'analysers:\n  api-keys:\n    keysInQueryUrgency: urgent\n', 'at analysers["api-keys"].keysInQueryUrgency'],
    ['a pattern that does not compile', "analysers:\n  prompt-injection:\n    rules:\n      - { label: broken, pattern: '(' }\n", 'at analysers["prompt-injection"].rules[5].pattern'],
    ['invalid YAML', 'analysers: [\n', 'adapt.yaml override'],
  ])('parseAdaptSettings_%s_throwsWithKeyPath', (_, override, path) => {
    const parse = () => parseAdaptSettings(defaultsText, override);

    expect(parse).toThrow(InvalidAdaptInput);
    expect(parse).toThrow(path);
  });
});
