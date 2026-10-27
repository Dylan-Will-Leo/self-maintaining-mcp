import { describe, expect, it } from 'vitest';
import { createFakeModel, unusedModel } from '../../../test/fake-model.js';
import { loadAdaptContextFixture, loadLlmFixture, loadAdaptSettingsFixture } from '../../../test/fixtures.js';
import { type AdaptContext, type AnalyserSettings, computeSignals, createMemoryDeadLetterSink, findingId, runAdapt, type UsageEvent } from '../index.js';
import { createToolConfusionAnalyser } from './tool-confusion.js';

const settings = await loadAdaptSettingsFixture();

const clock = () => new Date('2026-10-01T00:00:00.000Z');

const contextWithLogs = (logs: string) => loadAdaptContextFixture({ mcp: 'healthy', config: 'healthy', logs });

const analyse = (ctx: AdaptContext, thresholds?: Partial<AnalyserSettings<'tool-confusion'>>) =>
  createToolConfusionAnalyser({ ...settings.analysers['tool-confusion'], ...thresholds }).analyse(ctx, computeSignals(ctx.events), { clock, model: unusedModel() });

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

  it.each<[string, Partial<AnalyserSettings<'tool-confusion'>>, number]>([
    ['MinSessions', { minSessions: 35 }, 0],
    ['ConfusedRateAbove', { confusedRate: 0.3 }, 0],
    ['ConfusedRateBelow', { confusedRate: 0.29 }, 1],
  ])('analyse_custom%s_isRespected', async (_, thresholds, count) => {
    expect(await analyse(await contextWithLogs('confused-agent'), thresholds)).toHaveLength(count);
  });
});

describe('tool-confusion model step', () => {
  async function run(ctx: AdaptContext, response?: unknown) {
    const model = createFakeModel(response === undefined ? {} : { 'tool-confusion': response });
    const deadLetters = createMemoryDeadLetterSink();
    const report = await runAdapt(ctx, { settings, analysers: [createToolConfusionAnalyser(settings.analysers['tool-confusion'])], clock, model, deadLetters });
    const prompt = model.callsFor('tool-confusion')[0]?.messages.map((m) => m.text).join('\n') ?? '';
    return { report, deadLetters: deadLetters.deadLetters, prompt };
  }

  it('runAdapt_confusedAgentWithValidResponse_keepsRuleFindingAndAddsModelFinding', async () => {
    const ctx = await contextWithLogs('confused-agent');
    const rules = await analyse(ctx);

    const { report } = await run(ctx, await loadLlmFixture('tool-confusion', 'valid'));

    const target = { kind: 'tool', name: 'get_order' } as const;
    const modelId = findingId('tool-confusion', target, 'model');
    expect(report.findings.filter((f) => f.method === 'rules')).toEqual(rules.map((f) => ({ ...f, method: 'rules', related: [modelId] })));
    expect(report.findings.filter((f) => f.method === 'model')).toEqual([
      expect.objectContaining({ id: modelId, target, title: "get_order's orderId format misleads agents", related: [findingId('tool-confusion', target)] }),
    ]);
  });

  it('runAdapt_healthyWithEmptyResponse_givesNoFindings', async () => {
    const { report, deadLetters } = await run(await contextWithLogs('healthy'));

    expect(report.findings).toEqual([]);
    expect(deadLetters).toEqual([]);
  });

  it('runAdapt_malformedResponse_keepsRuleFindingAndDeadLettersTheStep', async () => {
    const ctx = await contextWithLogs('confused-agent');

    const { report, deadLetters } = await run(ctx, await loadLlmFixture('tool-confusion', 'malformed'));

    expect(report.findings.map((f) => f.method)).toEqual(['rules']);
    expect(deadLetters).toEqual([expect.objectContaining({ analyser: 'tool-confusion' })]);
  });

  it('runAdapt_confusedAgent_promptHoldsToolDefinitionsSignalsAndRuleFindings', async () => {
    const { prompt } = await run(await contextWithLogs('confused-agent'));

    expect(prompt).toMatch(/<data name="tools">\n.*"name":"get_order"/);
    expect(prompt).toMatch(/<data name="usage">\n.*"get_order":\{.*"toolErrors":\d+/);
    expect(prompt).toMatch(/<data name="rule_findings">\n.*get_order/);
  });
});
