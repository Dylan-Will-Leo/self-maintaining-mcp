import { describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { loadAdaptSettingsFixture, readSpecSettingsDefaults } from '../../test/fixtures.js';
import { InvalidApiInput } from './invalid-api-input.js';
import { parseSpecSettings } from './spec-settings.js';

const defaultsText = await readSpecSettingsDefaults();

const expectInvalid = (text: string, message: string) => {
  const parse = () => parseSpecSettings(text);
  expect(parse).toThrow(InvalidApiInput);
  expect(parse).toThrow(message);
};

describe('parseSpecSettings', () => {
  it('parseSpecSettings_configSpecYaml_holdsThePhase1Values', () => {
    const settings = parseSpecSettings(defaultsText);

    expect(settings.analysers['deprecated-operations']).toEqual({ enabled: true, sunsetWithinDays: 30, confidence: 1 });
    expect(settings.analysers['renamed-operations']).toEqual({ enabled: true, confidence: 1, candidateConfidence: 0.6 });
    expect(settings.analysers['auth-changes']).toEqual({ enabled: true, confidence: 1, serverConfidence: 0.7 });
    expect(settings.signals).toEqual({ trafficWindowHours: 168 });
    expect(settings.model).toEqual({ timeoutMs: 30_000, maxRetries: 2, maxTokens: 1_000, temperature: 0, findingConfidence: 0.7 });
    expect(settings.report).toMatchObject({ deadLetterOutputChars: 4_000, redaction: { minSecretLength: 16 } });
  });

  it('parseSpecSettings_redaction_matchesTheAdaptSecretExposureRules', async () => {
    const { minSecretLength, secretNames, keyShapes } = (await loadAdaptSettingsFixture()).analysers['secret-exposure'];

    expect(parseSpecSettings(defaultsText).report.redaction).toEqual({ minSecretLength, secretNames, keyShapes });
  });

  it('parseSpecSettings_noSignalsSection_defaultsTheTrafficWindowToAWeek', () => {
    const defaults = parse(defaultsText) as Record<string, unknown>;
    delete defaults.signals;
    const withoutSignals = stringify(defaults);

    expect(withoutSignals).not.toContain('trafficWindowHours');
    expect(parseSpecSettings(withoutSignals).signals).toEqual({ trafficWindowHours: 168 });
  });

  it('parseSpecSettings_everyBuiltAnalyser_hasASection', () => {
    expect(Object.keys(parseSpecSettings(defaultsText).analysers).sort()).toEqual([
      'auth-changes',
      'breaking-requests',
      'breaking-responses',
      'changelog-review',
      'deprecated-operations',
      'deprecation-headers',
      'new-fields',
      'new-operations',
      'removed-operations',
      'renamed-operations',
      'spec-drift',
      'undocumented-operations',
    ]);
  });

  it.each([
    ['a negative sunset window', 'sunsetWithinDays: 30', 'sunsetWithinDays: -1', 'analysers["deprecated-operations"].sunsetWithinDays'],
    ['a confidence above 1', 'candidateConfidence: 0.6', 'candidateConfidence: 1.5', 'analysers["renamed-operations"].candidateConfidence'],
    ['an unknown key', 'serverConfidence: 0.7', 'serverConfidence: 0.7\n    serverUrgency: low', 'analysers["auth-changes"]'],
    ['a traffic window of 0 hours', 'trafficWindowHours: 168', 'trafficWindowHours: 0', 'signals.trafficWindowHours'],
    ['a model timeout over the limit', 'timeoutMs: 30000', 'timeoutMs: 999999', 'model.timeoutMs'],
    ['a redaction length of 0', 'minSecretLength: 16', 'minSecretLength: 0', 'report.redaction.minSecretLength'],
  ])('parseSpecSettings_%s_throwsNamingTheKey', (_case, from, to, key) => {
    expect(defaultsText).toContain(from);
    expectInvalid(defaultsText.replace(from, to), key);
  });

  it('parseSpecSettings_missingSection_throwsNamingIt', () => {
    const withoutNewFields = defaultsText.replace('  new-fields:\n    confidence: 1\n', '');
    expect(withoutNewFields).not.toContain('new-fields');
    expectInvalid(withoutNewFields, 'analysers["new-fields"]');
  });

  it('parseSpecSettings_invalidYaml_throwsNamingTheFile', () => {
    expectInvalid('analysers: [', 'spec.yaml');
  });
});
