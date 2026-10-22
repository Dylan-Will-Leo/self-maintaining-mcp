import { describe, expect, it } from 'vitest';
import { loadUsageLogFixture } from '../../test/fixtures.js';
import { computeSignals, type UsageEvent } from './index.js';

const anEvent = (overrides: Partial<UsageEvent> = {}): UsageEvent => ({
  ts: '2026-09-01T10:00:00.000Z',
  userId: 'alice',
  sessionId: 'session-1',
  tool: 'get_order',
  argsHash: 'a'.repeat(64),
  durationMs: 10,
  outcome: 'ok',
  outputBytes: 100,
  ...overrides,
});

const eventsWithDurations = (count: number): UsageEvent[] =>
  Array.from({ length: count }, (_, i) => anEvent({ durationMs: (count - i) * 10 }));

describe('computeSignals', () => {
  it('computeSignals_healthyLog_returnsToolStats', async () => {
    const signals = computeSignals(await loadUsageLogFixture('healthy'));

    expect(signals.tools.get('get_order')).toEqual({
      calls: 34,
      okCalls: 34,
      deniedCalls: 0,
      errorsByCode: {},
      users: ['alice', 'support-bot'],
      p50Ms: 101,
      p95Ms: 239,
      maxMs: 250,
      p95OutputBytes: 143,
    });
  });

  it('computeSignals_healthyLog_returnsUserStats', async () => {
    const signals = computeSignals(await loadUsageLogFixture('healthy'));

    expect(signals.users.get('alice')).toEqual({
      calls: 130,
      tools: ['create_refund', 'delete_order', 'get_order', 'list_orders'],
      firstTs: '2026-09-01T14:00:00.000Z',
      lastTs: '2026-09-27T12:30:49.000Z',
    });
  });

  it('computeSignals_slowToolLog_countsTimeouts', async () => {
    const signals = computeSignals(await loadUsageLogFixture('slow-tool'));

    expect(signals.tools.get('list_orders')).toEqual({
      calls: 137,
      okCalls: 113,
      deniedCalls: 0,
      errorsByCode: { timeout: 24 },
      users: ['alice', 'support-bot'],
      p50Ms: 6569,
      p95Ms: 8000,
      maxMs: 8000,
      p95OutputBytes: 349,
    });
  });

  it('computeSignals_unknownToolLog_includesToolWithoutTimings', async () => {
    const signals = computeSignals(await loadUsageLogFixture('unknown-tool'));

    expect(signals.tools.get('cancel_order')).toEqual({
      calls: 10,
      okCalls: 0,
      deniedCalls: 0,
      errorsByCode: { unknown_tool: 10 },
      users: ['alice', 'support-bot'],
      p50Ms: 0,
      p95Ms: 0,
      maxMs: 0,
      p95OutputBytes: 0,
    });
  });

  it('computeSignals_noEvents_returnsEmptyMaps', () => {
    expect(computeSignals([])).toEqual({ tools: new Map(), users: new Map(), sessions: new Map() });
  });

  it('computeSignals_healthyLog_returnsOneSessionPerSessionIdSortedByTs', async () => {
    const events = await loadUsageLogFixture('healthy');

    const { sessions } = computeSignals(events);

    expect([...sessions.keys()].sort()).toEqual([...new Set(events.map((e) => e.sessionId))].sort());
    for (const [sessionId, session] of sessions) {
      expect(session.every((e) => e.sessionId === sessionId)).toBe(true);
      expect(session.map((e) => e.ts)).toEqual(session.map((e) => e.ts).sort());
    }
    expect([...sessions.values()].flat()).toHaveLength(events.length);
  });

  it('computeSignals_sameTs_keepsLogOrderWithinSession', () => {
    const first = anEvent({ ts: '2026-09-01T10:00:05.000Z', tool: 'list_orders' });
    const second = anEvent({ ts: '2026-09-01T10:00:05.000Z', tool: 'get_order' });
    const earliest = anEvent({ ts: '2026-09-01T10:00:00.000Z', tool: 'create_refund' });
    const other = anEvent({ sessionId: 'session-2' });

    const { sessions } = computeSignals([first, other, second, earliest]);

    expect(sessions).toEqual(
      new Map([
        ['session-1', [earliest, first, second]],
        ['session-2', [other]],
      ]),
    );
  });

  it('computeSignals_mixedTsPrecision_sortsSessionByTime', () => {
    const later = anEvent({ ts: '2026-09-01T10:00:00.500Z' });
    const earlier = anEvent({ ts: '2026-09-01T10:00:00Z' });

    expect(computeSignals([later, earlier]).sessions.get('session-1')).toEqual([earlier, later]);
  });

  it('computeSignals_deniedAndUnknownToolEvents_leftOutOfP95OutputBytes', () => {
    const events = [
      anEvent({ outputBytes: 100 }),
      anEvent({ outputBytes: 200, outcome: 'error', errorCode: 'timeout' }),
      anEvent({ outputBytes: 9999, outcome: 'denied' }),
      anEvent({ outputBytes: 9999, outcome: 'error', errorCode: 'unknown_tool' }),
    ];

    expect(computeSignals(events).tools.get('get_order')?.p95OutputBytes).toBe(200);
  });

  it('computeSignals_onlyDeniedCalls_returnsZeroP95OutputBytes', () => {
    const events = [anEvent({ outputBytes: 500, outcome: 'denied' }), anEvent({ outputBytes: 700, outcome: 'denied' })];

    expect(computeSignals(events).tools.get('get_order')?.p95OutputBytes).toBe(0);
  });

  it.each([
    [1, { p50Ms: 10, p95Ms: 10, maxMs: 10 }],
    [2, { p50Ms: 10, p95Ms: 20, maxMs: 20 }],
    [20, { p50Ms: 100, p95Ms: 190, maxMs: 200 }],
    [21, { p50Ms: 110, p95Ms: 200, maxMs: 210 }],
  ])('computeSignals_%iEvents_usesNearestRankPercentiles', (count, expected) => {
    const stats = computeSignals(eventsWithDurations(count)).tools.get('get_order');

    expect(stats).toEqual(expect.objectContaining(expected));
  });

  it('computeSignals_deniedEvent_countsCallButNotDuration', () => {
    const events = [
      anEvent({ durationMs: 10 }),
      anEvent({ durationMs: 999, outcome: 'denied', userId: 'bob' }),
    ];

    expect(computeSignals(events).tools.get('get_order')).toEqual({
      calls: 2,
      okCalls: 1,
      deniedCalls: 1,
      errorsByCode: {},
      users: ['alice', 'bob'],
      p50Ms: 10,
      p95Ms: 10,
      maxMs: 10,
      p95OutputBytes: 100,
    });
  });
});
