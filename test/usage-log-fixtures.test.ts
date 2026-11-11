import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../fixtures/logs/scripts/scenarios.js';
import { recordScenario } from '../fixtures/logs/scripts/record.js';
import { type UsageEvent, UsageEventSchema } from '../src/mcp/index.js';
import { loadUsageLogFixture } from './fixtures.js';

const WINDOW = { from: Date.parse('2026-09-01T00:00:00Z'), to: Date.parse('2026-09-30T23:59:59Z') };
const HEALTHY_TOOLS = ['create_refund', 'delete_order', 'get_order', 'list_orders'];

const p95 = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.95) - 1] ?? 0;
};

const durations = (events: readonly UsageEvent[], tool?: string) =>
  events.filter((e) => tool === undefined || e.tool === tool).map((e) => e.durationMs);

const bySession = (events: readonly UsageEvent[]) =>
  Map.groupBy(events, (e) => e.sessionId);

const repeatedCallsInSession = (events: readonly UsageEvent[]) =>
  [...bySession(events).values()].flatMap((session) => {
    const seen = new Set<string>();
    return session.filter((e) => {
      const key = `${e.tool}:${e.argsHash}`;
      const repeated = seen.has(key);
      seen.add(key);
      return repeated;
    });
  });

const hasChain = (session: readonly UsageEvent[]) =>
  session.some(
    (e, i) => e.tool === 'list_orders' && session[i + 1]?.tool === 'get_order' && session[i + 2]?.tool === 'create_refund',
  );

const chainedSessionShare = (events: readonly UsageEvent[]) => {
  const sessions = [...bySession(events).values()];
  return sessions.filter(hasChain).length / sessions.length;
};

const hourlyCounts = (events: readonly UsageEvent[]) =>
  [...Map.groupBy(events, (e) => e.ts.slice(0, 13)).values()].map((hour) => hour.length).sort((a, b) => a - b);

const tools = (events: readonly UsageEvent[]) => [...new Set(events.map((e) => e.tool))].sort();

const logs = await Promise.all(Object.keys(SCENARIOS).map(async (name) => [name, await loadUsageLogFixture(name)] as const));
const log = (name: keyof typeof SCENARIOS) => logs.find(([n]) => n === name)?.[1] ?? expect.unreachable();

describe('recorded usage logs', () => {
  it.each(Object.entries(SCENARIOS))('recordScenario_%s_equalsCommittedLog', async (name, scenario) => {
    expect(await recordScenario(scenario)).toEqual(await loadUsageLogFixture(name));
  });

  it.each(logs)('events_%s_parseAndFallInsideTheWindow', (_, events) => {
    for (const event of events) expect(UsageEventSchema.parse(event)).toEqual(event);
    expect(events.filter((e) => Date.parse(e.ts) < WINDOW.from || Date.parse(e.ts) > WINDOW.to)).toEqual([]);
    expect(new Set(events.map((e) => e.userId))).toEqual(new Set(['alice', 'support-bot']));
  });

  it.each(logs)('events_%s_haveKeyIdsAndNoRawKeys', (_, events) => {
    expect(events.filter((e) => e.keyId === undefined || e.clientName === undefined)).toEqual([]);
    expect(JSON.stringify(events)).not.toMatch(/fake-key/);
  });
});

describe('logs/healthy', () => {
  const events = log('healthy');

  it('healthy_calls_coverAllFourToolsWithAbout200Calls', () => {
    expect(tools(events)).toEqual(HEALTHY_TOOLS);
    expect(events.length).toBeGreaterThanOrEqual(180);
    expect(events.length).toBeLessThanOrEqual(220);
  });

  it('healthy_outcomes_areAllOk', () => {
    expect(events.filter((e) => e.outcome !== 'ok')).toEqual([]);
  });

  it('healthy_latency_hasP95Under300Ms', () => {
    expect(p95(durations(events))).toBeLessThan(300);
  });

  it('healthy_sessions_neverRepeatArguments', () => {
    expect(repeatedCallsInSession(events)).toEqual([]);
  });

  it('healthy_sessions_rarelyChainListGetRefund', () => {
    expect(chainedSessionShare(events)).toBeLessThan(0.2);
  });

  it('healthy_supportBot_onlyReads', () => {
    expect(tools(events.filter((e) => e.userId === 'support-bot'))).toEqual(['get_order', 'list_orders']);
  });
});

describe('problem logs', () => {
  it('unusedTool_deleteOrder_isNeverCalled', () => {
    expect(tools(log('unused-tool'))).toEqual(['create_refund', 'get_order', 'list_orders']);
  });

  it('overusedTool_getOrder_isAbout80PercentAndRepeatedInSessions', () => {
    const events = log('overused-tool');

    const share = events.filter((e) => e.tool === 'get_order').length / events.length;

    expect(share).toBeGreaterThanOrEqual(0.75);
    expect(share).toBeLessThanOrEqual(0.85);
    expect(repeatedCallsInSession(events).filter((e) => e.tool === 'get_order').length).toBeGreaterThan(40);
  });

  it('slowTool_listOrders_hasP95Over5sAndTimeouts', () => {
    const events = log('slow-tool');

    expect(p95(durations(events, 'list_orders'))).toBeGreaterThan(5000);
    expect(p95(durations(events.filter((e) => e.tool !== 'list_orders')))).toBeLessThan(300);
    expect(events.filter((e) => e.errorCode === 'timeout').length).toBeGreaterThanOrEqual(3);
    expect(events.filter((e) => e.outcome === 'error' && e.errorCode !== 'timeout')).toEqual([]);
  });

  it('confusedAgent_sessions_retryGetOrderThenSwitchToListOrders', () => {
    const confused = [...bySession(log('confused-agent')).values()].filter((session) =>
      session.some(
        (e, i) =>
          e.tool === 'get_order' &&
          e.errorCode === 'tool_error' &&
          session[i + 1]?.tool === 'get_order' &&
          session[i + 1]?.argsHash !== e.argsHash &&
          session[i + 1]?.outcome === 'error' &&
          session[i + 2]?.tool === 'list_orders' &&
          session[i + 2]?.outcome === 'ok',
      ),
    );

    expect(confused.length).toBeGreaterThanOrEqual(5);
  });

  it('chainedCalls_listGetRefund_isInMostSessions', () => {
    expect(chainedSessionShare(log('chained-calls'))).toBeGreaterThan(0.6);
  });

  it('unknownTool_cancelOrder_isCalledRepeatedlyAsUnknown', () => {
    const cancels = log('unknown-tool').filter((e) => e.tool === 'cancel_order');

    expect(cancels.length).toBeGreaterThanOrEqual(10);
    expect(cancels.every((e) => e.outcome === 'error' && e.errorCode === 'unknown_tool')).toBe(true);
  });

  it('usageSpike_supportBot_makes50TimesItsUsualCallsInOneHour', () => {
    const counts = hourlyCounts(log('usage-spike').filter((e) => e.userId === 'support-bot'));
    const spike = counts.at(-1) ?? 0;
    const usual = counts[Math.floor((counts.length - 1) / 2)] ?? 0;

    expect(spike).toBeGreaterThanOrEqual(50 * usual);
  });

  it('injectedOutput_flags_areTagBlockOnGetOrderOnly', () => {
    const flagged = log('injected-output').filter((e) => e.outputFlags !== undefined);

    expect(flagged.length).toBeGreaterThan(1);
    expect(new Set(flagged.map((e) => `${e.tool} ${e.outputFlags?.join(',') ?? ''}`))).toEqual(new Set(['get_order tag-block']));
  });

  it('sharedKey_supportBotKey_isUsedFromTwoClientsAndAliceFromOne', () => {
    const clients = (userId: string) => [...new Set(log('shared-key').filter((e) => e.userId === userId).map((e) => e.clientName))].sort();

    expect(clients('support-bot')).toEqual(['ci-runner', 'support-desk']);
    expect(clients('alice')).toHaveLength(1);
  });

  it('injectedOutput_withoutFlags_matchesHealthy', () => {
    const withoutOutput = (events: readonly UsageEvent[]) =>
      events.map(({ ts, userId, sessionId, tool, argsHash, durationMs, outcome }) => ({ ts, userId, sessionId, tool, argsHash, durationMs, outcome }));

    expect(withoutOutput(log('injected-output'))).toEqual(withoutOutput(log('healthy')));
  });

  it.each(['unused-tool', 'overused-tool', 'slow-tool', 'chained-calls', 'unknown-tool', 'usage-spike', 'shared-key'] as const)(
    '%s_outsideItsProblem_hasNoDeniedOrToolErrors',
    (name) => {
      expect(log(name).filter((e) => e.outcome === 'denied' || e.errorCode === 'tool_error')).toEqual([]);
    },
  );
});
