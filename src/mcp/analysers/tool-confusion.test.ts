import { describe, expect, it } from 'vitest';
import { unusedModel } from '../../../test/fake-model.js';
import { loadAdaptContextFixture } from '../../../test/fixtures.js';
import { type AdaptContext, computeSignals, findingId, type UsageEvent } from '../index.js';
import { createToolConfusionAnalyser, type ToolConfusionThresholds } from './tool-confusion.js';

const clock = () => new Date('2026-10-01T00:00:00.000Z');

const contextWithLogs = (logs: string) => loadAdaptContextFixture({ mcp: 'healthy', config: 'healthy', logs });

const analyse = (ctx: AdaptContext, thresholds?: ToolConfusionThresholds) =>
  createToolConfusionAnalyser(thresholds).analyse(ctx, computeSignals(ctx.events), { clock, model: unusedModel() });

const anEvent = (overrides: Partial<UsageEvent> = {}): UsageEvent => ({
  ts: '2026-09-10T10:00:00.000Z',
  userId: 'alice',
  sessionId: 'session-1',
  tool: 'get_order',
  argsHash: 'a'.repeat(64),
  durationMs: 100,
  outcome: 'ok',
  outputBytes: 100,
  ...overrides,
});

const toolError = (overrides: Partial<UsageEvent> = {}) => anEvent({ outcome: 'error', errorCode: 'tool_error', ...overrides });

const sessions = (count: number, calls: (sessionId: string) => UsageEvent[]) =>
  Array.from({ length: count }, (_, i) => calls(`session-${i}`)).flat();

describe('tool-confusion', () => {
  it('analyse_confusedAgentLog_flagsGetOrderWithRetryAndReplacement', async () => {
    expect(await analyse(await contextWithLogs('confused-agent'))).toEqual([
      {
        id: findingId('tool-confusion', { kind: 'tool', name: 'get_order' }),
        analyser: 'tool-confusion',
        category: 'optimisation',
        urgency: 'medium',
        confidence: 0.8,
        target: { kind: 'tool', name: 'get_order' },
        title: 'Agents get get_order wrong in 10 of 34 sessions',
        evidence: [
          { source: 'logs', ref: 'get_order', detail: '10 of 34 sessions fail on get_order (29.4%, threshold 10%)' },
          { source: 'logs', ref: 'get_order', detail: '10 sessions retry with changed arguments after an error' },
          { source: 'logs', ref: 'get_order', detail: '10 sessions switch to list_orders after an error' },
        ],
        suggestion:
          'Clarify the get_order parameter names and descriptions agents get wrong, and say when to use get_order instead of list_orders.',
        related: [],
      },
    ]);
  });

  it.each(['healthy', 'slow-tool', 'unknown-tool', 'overused-tool', 'chained-calls', 'usage-spike'])(
    'analyse_%sLog_returnsNoFindings',
    async (logs) => {
      expect(await analyse(await contextWithLogs(logs))).toEqual([]);
    },
  );

  it('analyse_retryWithSameArguments_isNotConfusion', async () => {
    const events = sessions(5, (sessionId) => [toolError({ sessionId }), anEvent({ sessionId })]);

    expect(await analyse({ ...(await contextWithLogs('healthy')), events })).toEqual([]);
  });

  it('analyse_errorEndingTheSession_isNotConfusion', async () => {
    const events = sessions(5, (sessionId) => [anEvent({ sessionId }), toolError({ sessionId })]);

    expect(await analyse({ ...(await contextWithLogs('healthy')), events })).toEqual([]);
  });

  it('analyse_mostCallsAreToolErrors_isHighWithRetryOnly', async () => {
    const events = sessions(5, (sessionId) => [toolError({ sessionId }), anEvent({ sessionId, argsHash: 'b'.repeat(64), outcome: 'error', errorCode: 'tool_error' })]);

    expect(await analyse({ ...(await contextWithLogs('healthy')), events })).toEqual([
      expect.objectContaining({
        urgency: 'high',
        evidence: [
          { source: 'logs', ref: 'get_order', detail: '5 of 5 sessions fail on get_order (100%, threshold 10%)' },
          { source: 'logs', ref: 'get_order', detail: '5 sessions retry with changed arguments after an error' },
        ],
        suggestion: 'Clarify the get_order parameter names and descriptions agents get wrong.',
      }),
    ]);
  });

  it.each<[string, ToolConfusionThresholds, number]>([
    ['MinSessions', { minSessions: 35 }, 0],
    ['ConfusedRateAbove', { confusedRate: 0.3 }, 0],
    ['ConfusedRateBelow', { confusedRate: 0.29 }, 1],
  ])('analyse_custom%s_isRespected', async (_, thresholds, count) => {
    expect(await analyse(await contextWithLogs('confused-agent'), thresholds)).toHaveLength(count);
  });
});
