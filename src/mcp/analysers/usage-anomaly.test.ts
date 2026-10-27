import { describe, expect, it } from 'vitest';
import { createFakeModel } from '../../../test/fake-model.js';
import { loadAdaptContextFixture, loadLlmFixture, loadAdaptSettingsFixture } from '../../../test/fixtures.js';
import { type AdaptContext, type AnalyserSettings, createMemoryDeadLetterSink, type Finding, findingId, runAdapt, type UsageEvent } from '../index.js';
import { createUsageAnomalyAnalyser } from './usage-anomaly.js';

const settings = await loadAdaptSettingsFixture();

const clock = () => new Date('2026-10-01T00:00:00.000Z');

const contextWithLogs = (logs: string) => loadAdaptContextFixture({ mcp: 'healthy', config: 'healthy', logs });

async function run(ctx: AdaptContext, response?: unknown, thresholds?: Partial<AnalyserSettings<'usage-anomaly'>>) {
  const model = createFakeModel(response === undefined ? {} : { 'usage-anomaly': response });
  const deadLetters = createMemoryDeadLetterSink();
  const report = await runAdapt(ctx, { settings, analysers: [createUsageAnomalyAnalyser({ ...settings.analysers['usage-anomaly'], ...thresholds })], clock, model, deadLetters });
  const prompt = model.callsFor('usage-anomaly')[0]?.messages.map((m) => m.text).join('\n') ?? '';
  return { report, deadLetters: deadLetters.deadLetters, prompt };
}

const ruleTargets = (findings: readonly Finding[]) => findings.filter((f) => f.method === 'rules').map((f) => f.target.name);

const callsInHour = (hour: string, count: number): UsageEvent[] =>
  Array.from({ length: count }, (_, i) => ({
    ts: `${hour}:${String(Math.floor(i / 60) % 60).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z`,
    userId: 'bob',
    sessionId: `bob-${hour}`,
    tool: 'get_order',
    argsHash: 'a'.repeat(64),
    durationMs: 10,
    outcome: 'ok' as const,
    outputBytes: 100,
  }));

describe('usage-anomaly', () => {
  it('runAdapt_usageSpikeWithValidResponse_givesRuleAndModelFindingForSupportBot', async () => {
    const { report } = await run(await contextWithLogs('usage-spike'), await loadLlmFixture('usage-anomaly', 'valid'));

    const target = { kind: 'grant', name: 'support-bot' } as const;
    const ruleId = findingId('usage-anomaly', target);
    const modelId = findingId('usage-anomaly', target, 'model');
    expect(report.findings).toEqual([
      {
        id: ruleId,
        analyser: 'usage-anomaly',
        category: 'security',
        method: 'rules',
        urgency: 'high',
        confidence: 0.9,
        target,
        title: 'support-bot made 252 calls in one hour, 50x its median',
        evidence: [{ source: 'logs', ref: 'support-bot 2026-09-20T14', detail: '252 calls in the hour, 50x the median of 5' }],
        suggestion: "Check whether support-bot's API key leaked, rotate it if so, and lower support-bot's rate limit.",
        related: [modelId],
      },
      expect.objectContaining({ id: modelId, method: 'model', target, related: [ruleId] }),
    ]);
  });

  it.each(['healthy', 'unused-tool', 'overused-tool', 'slow-tool', 'confused-agent', 'chained-calls', 'unknown-tool'])(
    'runAdapt_%sLogsWithEmptyResponse_givesNoFindings',
    async (logs) => {
      const { report } = await run(await contextWithLogs(logs));

      expect(report.findings).toEqual([]);
    },
  );

  it.each<[string, Partial<AnalyserSettings<'usage-anomaly'>>, readonly string[]]>([
    ['Defaults', {}, ['support-bot']],
    ['SpikeFactorAboveTheSpike', { spikeFactor: 51 }, []],
    ['SpikeFactorAtTheSpike', { spikeFactor: 50 }, ['support-bot']],
    ['MinSpikeCallsAboveTheSpike', { minSpikeCalls: 253 }, []],
    ['MinSpikeCallsAtTheSpike', { minSpikeCalls: 252 }, ['support-bot']],
  ])('runAdapt_usageSpikeWith%s_respectsThresholds', async (_, thresholds, expected) => {
    const { report } = await run(await contextWithLogs('usage-spike'), undefined, thresholds);

    expect(ruleTargets(report.findings)).toEqual(expected);
  });

  it('runAdapt_lowThresholdsOnHealthy_flagsTheSmallPeak', async () => {
    const { report } = await run(await contextWithLogs('healthy'), undefined, { spikeFactor: 1.5, minSpikeCalls: 6 });

    expect(ruleTargets(report.findings)).toEqual(['alice']);
  });

  it('runAdapt_twoSpikeHours_givesOneFindingWithAnEvidenceLinePerHour', async () => {
    const quiet = ['2026-09-02T10', '2026-09-03T10', '2026-09-04T10', '2026-09-05T10', '2026-09-06T10'].flatMap((hour) => callsInHour(hour, 2));
    const events = [...quiet, ...callsInHour('2026-09-07T10', 60), ...callsInHour('2026-09-08T10', 80)];
    const ctx = { ...(await contextWithLogs('healthy')), events };

    const { report } = await run(ctx);

    expect(report.findings.map((f) => f.evidence.map((e) => e.detail))).toEqual([
      ['60 calls in the hour, 30x the median of 2', '80 calls in the hour, 40x the median of 2'],
    ]);
  });

  it('runAdapt_usageSpike_promptHoldsHourlyCountsToolsAndRuleFindings', async () => {
    const { prompt } = await run(await contextWithLogs('usage-spike'));

    expect(prompt).toContain('"2026-09-20T14":252');
    expect(prompt).toMatch(/"userId":"support-bot"/);
    expect(prompt).toMatch(/"tools":\{"get_order":\{"calls":\d+,"firstTs":"/);
    expect(prompt).toMatch(/<data name="rule_findings">\n.*support-bot made 252 calls/);
  });

  it('runAdapt_malformedResponse_keepsRuleFindingAndDeadLettersTheStep', async () => {
    const { report, deadLetters } = await run(await contextWithLogs('usage-spike'), await loadLlmFixture('usage-anomaly', 'malformed'));

    expect(report.findings.map((f) => f.method)).toEqual(['rules']);
    expect(deadLetters).toEqual([expect.objectContaining({ reason: expect.stringMatching(/mallory/) })]);
  });
});
