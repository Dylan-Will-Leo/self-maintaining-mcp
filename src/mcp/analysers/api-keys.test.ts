import { describe, expect, it } from 'vitest';
import { unusedModel } from '../../../test/fake-model.js';
import { loadAdaptContextFixture, loadAdaptSettingsFixture } from '../../../test/fixtures.js';
import { type AdaptContext, type AnalyserSettings, computeSignals, createMemoryDeadLetterSink, findingId, runAdapt } from '../index.js';
import { createApiKeysAnalyser } from './api-keys.js';

const settings = await loadAdaptSettingsFixture();

const clock = () => new Date('2026-10-01T00:00:00.000Z');

const contextWithConfig = (config: string) => loadAdaptContextFixture({ mcp: 'healthy', config, logs: 'healthy' });

const analyse = (ctx: AdaptContext, thresholds?: Partial<AnalyserSettings<'api-keys'>>) =>
  createApiKeysAnalyser({ ...settings.analysers['api-keys'], ...thresholds }).analyse(ctx, computeSignals(ctx.events), { clock, model: unusedModel() });

const withMaxKeyAgeDays = async (maxKeyAgeDays: number): Promise<AdaptContext> => {
  const ctx = await contextWithConfig('healthy');
  return { ...ctx, config: { ...ctx.config, auth: { kind: 'api-key', keysInQuery: false, maxKeyAgeDays } } };
};

describe('api-keys', () => {
  it('analyse_weakApiKeys_flagsKeysInQueryAndNoExpiry', async () => {
    const queryTarget = { kind: 'config', name: 'auth.keysInQuery' } as const;
    const ageTarget = { kind: 'config', name: 'auth.maxKeyAgeDays' } as const;

    expect(await analyse(await contextWithConfig('weak-api-keys'))).toEqual([
      {
        id: findingId('api-keys', queryTarget),
        analyser: 'api-keys',
        category: 'security',
        urgency: 'high',
        confidence: 1,
        target: queryTarget,
        title: 'API keys are accepted in the query string',
        evidence: [{ source: 'config', ref: 'server.yaml auth.keysInQuery', detail: 'keys accepted in the query string' }],
        suggestion: 'Accept keys only in the Authorization header, so they stay out of URLs and logs.',
        related: [],
      },
      {
        id: findingId('api-keys', ageTarget),
        analyser: 'api-keys',
        category: 'security',
        urgency: 'medium',
        confidence: 1,
        target: ageTarget,
        title: 'API keys never expire',
        evidence: [{ source: 'config', ref: 'server.yaml auth.maxKeyAgeDays', detail: 'keys never expire' }],
        suggestion: 'Set maxKeyAgeDays to 90 or less and rotate keys.',
        related: [],
      },
    ]);
  });

  it('analyse_healthyConfig_returnsNoFindings', async () => {
    expect(await analyse(await contextWithConfig('healthy'))).toEqual([]);
  });

  it.each<[string, number, Partial<AnalyserSettings<'api-keys'>> | undefined, readonly string[]]>([
    ['OverDefault', 730, undefined, ['keys valid for 730 days (threshold 365)']],
    ['AtDefault', 365, undefined, []],
    ['OverCustom', 120, { maxKeyAgeDays: 90 }, ['keys valid for 120 days (threshold 90)']],
    ['UnderCustom', 60, { maxKeyAgeDays: 90 }, []],
  ])('analyse_keyAge%s_isRespected', async (_, days, thresholds, details) => {
    const findings = await analyse(await withMaxKeyAgeDays(days), thresholds);

    expect(findings.flatMap((f) => f.evidence.map((e) => e.detail))).toEqual(details);
  });

  it('runAdapt_oauthConfig_skipsAnalyser', async () => {
    const report = await runAdapt(await contextWithConfig('oauth-healthy'), { settings, analysers: [createApiKeysAnalyser(settings.analysers['api-keys'])], clock, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() });

    expect(report.skipped).toEqual([{ analyser: 'api-keys', reason: 'does not apply' }]);
  });
});
