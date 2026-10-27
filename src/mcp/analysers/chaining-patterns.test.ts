import { describe, expect, it } from 'vitest';
import { createFakeModel } from '../../../test/fake-model.js';
import { loadAdaptContextFixture, loadLlmFixture, loadAdaptSettingsFixture } from '../../../test/fixtures.js';
import { type AdaptContext, type AnalyserSettings, createMemoryDeadLetterSink, findingId, runAdapt, type UsageEvent } from '../index.js';
import { createChainingPatternsAnalyser } from './chaining-patterns.js';

const settings = await loadAdaptSettingsFixture();

const clock = () => new Date('2026-10-01T00:00:00.000Z');

const CHAIN = 'list_orders → get_order → create_refund';

const contextWithLogs = (logs: string) => loadAdaptContextFixture({ mcp: 'healthy', config: 'healthy', logs });

async function run(ctx: AdaptContext, response?: unknown, thresholds?: Partial<AnalyserSettings<'chaining-patterns'>>) {
  const model = createFakeModel(response === undefined ? {} : { 'chaining-patterns': response });
  const deadLetters = createMemoryDeadLetterSink();
  const report = await runAdapt(ctx, { settings, analysers: [createChainingPatternsAnalyser({ ...settings.analysers['chaining-patterns'], ...thresholds })], clock, model, deadLetters });
  const prompt = model.callsFor('chaining-patterns')[0]?.messages.map((m) => m.text).join('\n') ?? '';
  return { report, deadLetters: deadLetters.deadLetters, prompt };
}

const anEvent = (sessionId: string, tool: string, i: number): UsageEvent => ({
  ts: new Date(Date.UTC(2026, 8, 10, 10, 0, i)).toISOString(),
  userId: 'alice',
  sessionId,
  tool,
  argsHash: 'a'.repeat(64),
  durationMs: 10,
  outcome: 'ok',
  outputBytes: 100,
});

const sessionsOf = (count: number, tools: readonly string[], prefix = 's'): UsageEvent[] =>
  Array.from({ length: count }, (_, s) => tools.map((tool, i) => anEvent(`${prefix}-${s}`, tool, i))).flat();

const withEvents = async (events: UsageEvent[]): Promise<AdaptContext> => ({ ...(await contextWithLogs('healthy')), events });

const ruleFindings = (report: { findings: readonly { method: string; target: { name: string } }[] }) =>
  report.findings.filter((f) => f.method === 'rules').map((f) => f.target.name);

describe('chaining-patterns', () => {
  it('runAdapt_chainedCallsWithValidResponse_givesRuleAndModelFindingLinked', async () => {
    const { report } = await run(await contextWithLogs('chained-calls'), await loadLlmFixture('chaining-patterns', 'valid'));

    const target = { kind: 'server', name: CHAIN } as const;
    const ruleId = findingId('chaining-patterns', target);
    const modelId = findingId('chaining-patterns', target, 'model');
    expect(report.findings).toEqual([
      {
        id: ruleId,
        analyser: 'chaining-patterns',
        category: 'optimisation',
        method: 'rules',
        urgency: 'medium',
        confidence: 0.8,
        target,
        title: `${CHAIN} runs in 28 of 40 sessions`,
        evidence: [{ source: 'logs', ref: CHAIN, detail: '28 of 40 sessions (70%, threshold 40%)' }],
        suggestion: 'Add one task-shaped tool that does list_orders, get_order and create_refund in one call. Keep the three tools for other uses.',
        related: [modelId],
      },
      expect.objectContaining({ id: modelId, method: 'model', target, related: [ruleId] }),
    ]);
  });

  it.each(['healthy', 'unused-tool', 'overused-tool', 'slow-tool', 'confused-agent', 'unknown-tool', 'usage-spike'])(
    'runAdapt_%sLogsWithEmptyResponse_givesNoFindings',
    async (logs) => {
      const { report } = await run(await contextWithLogs(logs));

      expect(report.findings).toEqual([]);
    },
  );

  it('runAdapt_rotationOfAChain_givesOneRuleFinding', async () => {
    const ctx = await withEvents(sessionsOf(12, ['list_orders', 'get_order', 'create_refund', 'list_orders']));

    const { report } = await run(ctx);

    expect(ruleFindings(report)).toEqual([CHAIN]);
  });

  it('runAdapt_chainRepeatedInOneSession_countsTheSessionOnce', async () => {
    const chained = sessionsOf(5, ['list_orders', 'get_order', 'create_refund', 'list_orders', 'get_order', 'create_refund']);
    const plain = sessionsOf(10, ['get_order'], 'plain');

    const { report } = await run(await withEvents([...chained, ...plain]), undefined, { chainRate: 0.3, minSessions: 5 });

    expect(report.findings[0]?.evidence[0]?.detail).toBe('5 of 15 sessions (33.3%, threshold 30%)');
  });

  it('runAdapt_chainWithARepeatedTool_givesNoRuleFinding', async () => {
    const { report } = await run(await withEvents(sessionsOf(12, ['get_order', 'get_order', 'create_refund'])));

    expect(report.findings).toEqual([]);
  });

  it.each<[string, Partial<AnalyserSettings<'chaining-patterns'>>, readonly string[]]>([
    ['Defaults', {}, [CHAIN]],
    ['ChainRateAboveTheChain', { chainRate: 0.75 }, []],
    ['ChainRateAtTheRefundThenDeleteChain', { chainRate: 0.3 }, [CHAIN, 'create_refund → list_orders → delete_order']],
    ['MinSessionsAboveTheChain', { minSessions: 29 }, []],
    ['MinSessionsAtTheChain', { minSessions: 28 }, [CHAIN]],
  ])('runAdapt_chainedCallsWith%s_respectsThresholds', async (_, thresholds, expected) => {
    const { report } = await run(await contextWithLogs('chained-calls'), undefined, thresholds);

    expect(ruleFindings(report)).toEqual(expected);
  });

  it('runAdapt_chainedCalls_promptHoldsChainsToolsAndRuleFindings', async () => {
    const { prompt } = await run(await contextWithLogs('chained-calls'));

    expect(prompt).toContain(`{"chain":"${CHAIN}","sessions":28}`);
    expect(prompt).toContain('"totalSessions":40');
    expect(prompt).toMatch(/<data name="tools">\n.*"name":"create_refund"/);
    expect(prompt).toMatch(/<data name="rule_findings">\n.*runs in 28 of 40 sessions/);
  });

  it('runAdapt_malformedResponse_keepsRuleFindingAndDeadLettersTheStep', async () => {
    const { report, deadLetters } = await run(await contextWithLogs('chained-calls'), await loadLlmFixture('chaining-patterns', 'malformed'));

    expect(ruleFindings(report)).toEqual([CHAIN]);
    expect(report.findings).toHaveLength(1);
    expect(deadLetters).toEqual([expect.objectContaining({ reason: expect.stringMatching(/delete_order → get_order → list_orders/) })]);
  });
});
