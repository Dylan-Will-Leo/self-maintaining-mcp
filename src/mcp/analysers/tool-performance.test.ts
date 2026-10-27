import { describe, expect, it } from 'vitest';
import { unusedModel } from '../../../test/fake-model.js';
import { loadAdaptContextFixture, loadAdaptSettingsFixture } from '../../../test/fixtures.js';
import { type AdaptContext, type AnalyserSettings, computeSignals, findingId, type UsageEvent } from '../index.js';
import { createToolPerformanceAnalyser } from './tool-performance.js';

const settings = await loadAdaptSettingsFixture();

const clock = () => new Date('2026-10-01T00:00:00.000Z');

const contextWithLogs = (logs: string) => loadAdaptContextFixture({ mcp: 'healthy', config: 'healthy', logs });

const analyse = (ctx: AdaptContext, thresholds?: Partial<AnalyserSettings<'tool-performance'>>) =>
  createToolPerformanceAnalyser({ ...settings.analysers['tool-performance'], ...thresholds }).analyse(ctx, computeSignals(ctx.events), { clock, model: unusedModel() });

const anEvent = (overrides: Partial<UsageEvent> = {}): UsageEvent => ({
  ts: '2026-09-10T10:00:00.000Z',
  userId: 'alice',
  sessionId: 'session-1',
  tool: 'list_orders',
  argsHash: 'a'.repeat(64),
  durationMs: 100,
  outcome: 'ok',
  outputBytes: 100,
  ...overrides,
});

const eventsWith = (count: number, overrides: Partial<UsageEvent>): UsageEvent[] =>
  Array.from({ length: count }, () => anEvent(overrides));

describe('tool-performance', () => {
  it('analyse_slowToolLog_flagsListOrdersWithBothThresholds', async () => {
    expect(await analyse(await contextWithLogs('slow-tool'))).toEqual([
      {
        id: findingId('tool-performance', { kind: 'tool', name: 'list_orders' }),
        analyser: 'tool-performance',
        category: 'optimisation',
        urgency: 'medium',
        confidence: 0.9,
        target: { kind: 'tool', name: 'list_orders' },
        title: 'list_orders is slow and failing',
        evidence: [
          { source: 'logs', ref: 'list_orders', detail: 'p95 8000 ms over 137 calls (threshold 2000 ms)' },
          { source: 'logs', ref: 'list_orders', detail: '24 of 137 calls timed out (17.5%, threshold 5%)' },
        ],
        suggestion:
          'Add pagination or caching to list_orders to cut its latency. Make list_orders fail fast or raise the server timeout, so calls stop timing out.',
        related: [],
      },
    ]);
  });

  it.each(['healthy', 'confused-agent'])('analyse_%sLog_returnsNoFindings', async (logs) => {
    expect(await analyse(await contextWithLogs(logs))).toEqual([]);
  });

  it('analyse_slowToolUnderMinCalls_returnsNoFindings', async () => {
    const ctx = { ...(await contextWithLogs('healthy')), events: eventsWith(19, { durationMs: 9000 }) };

    expect(await analyse(ctx)).toEqual([]);
  });

  it('analyse_mostCallsFail_isHigh', async () => {
    const events = [...eventsWith(15, { outcome: 'error', errorCode: 'protocol_error' }), ...eventsWith(10, {})];
    const ctx = { ...(await contextWithLogs('healthy')), events };

    expect(await analyse(ctx)).toEqual([
      expect.objectContaining({
        urgency: 'high',
        evidence: [{ source: 'logs', ref: 'list_orders', detail: '15 of 25 calls failed (60%, threshold 5%): 15 protocol_error' }],
        suggestion: 'Fix the errors list_orders throws, so calls stop failing.',
      }),
    ]);
  });

  it('analyse_timeoutsAndProtocolErrors_listsBoth', async () => {
    const events = [
      ...eventsWith(3, { outcome: 'error', errorCode: 'timeout' }),
      ...eventsWith(2, { outcome: 'error', errorCode: 'protocol_error' }),
      ...eventsWith(15, {}),
    ];
    const ctx = { ...(await contextWithLogs('healthy')), events };

    expect(await analyse(ctx)).toEqual([
      expect.objectContaining({
        urgency: 'medium',
        evidence: [{ source: 'logs', ref: 'list_orders', detail: '5 of 20 calls failed (25%, threshold 5%): 3 timeout, 2 protocol_error' }],
        suggestion:
          'Make list_orders fail fast or raise the server timeout, so calls stop timing out. Fix the errors list_orders throws, so calls stop failing.',
      }),
    ]);
  });

  it.each([
    ['P95Ms', { p95Ms: 8000, failureRate: 0.1 }, ['24 of 137 calls timed out (17.5%, threshold 10%)']],
    ['FailureRate', { failureRate: 0.18 }, ['p95 8000 ms over 137 calls (threshold 2000 ms)']],
    ['P95MsJustBelow', { p95Ms: 7999, failureRate: 0.2 }, ['p95 8000 ms over 137 calls (threshold 7999 ms)']],
    ['MinCalls', { minCalls: 138 }, []],
  ])('analyse_custom%s_isRespected', async (_, thresholds: Partial<AnalyserSettings<'tool-performance'>>, details) => {
    const findings = await analyse(await contextWithLogs('slow-tool'), thresholds);

    expect(findings.flatMap((f) => f.evidence.map((e) => e.detail))).toEqual(details);
  });
});
