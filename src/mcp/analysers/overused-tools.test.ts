import { describe, expect, it } from 'vitest';
import { createFakeModel, unusedModel } from '../../../test/fake-model.js';
import { loadAdaptContextFixture, loadLlmFixture, loadAdaptSettingsFixture } from '../../../test/fixtures.js';
import { type AdaptContext, type AnalyserSettings, computeSignals, createMemoryDeadLetterSink, findingId, runAdapt } from '../index.js';
import { createOverusedToolsAnalyser } from './overused-tools.js';

const settings = await loadAdaptSettingsFixture();

const clock = () => new Date('2026-10-01T00:00:00.000Z');

const contextWithLogs = (logs: string) => loadAdaptContextFixture({ mcp: 'healthy', config: 'healthy', logs });

const analyse = (ctx: AdaptContext, thresholds?: Partial<AnalyserSettings<'overused-tools'>>) =>
  createOverusedToolsAnalyser({ ...settings.analysers['overused-tools'], ...thresholds }).analyse(ctx, computeSignals(ctx.events), { clock, model: unusedModel() });

const SHARE_DETAIL = '80% of 200 calls (threshold 75%)';
const REPEAT_DETAIL = '80 of 160 calls repeat arguments already sent in the same session (50%, threshold 20%)';

describe('overused-tools', () => {
  it('analyse_overusedToolLog_flagsGetOrderWithShareAndRepeats', async () => {
    expect(await analyse(await contextWithLogs('overused-tool'))).toEqual([
      {
        id: findingId('overused-tools', { kind: 'tool', name: 'get_order' }),
        analyser: 'overused-tools',
        category: 'optimisation',
        urgency: 'medium',
        confidence: 0.8,
        target: { kind: 'tool', name: 'get_order' },
        title: 'get_order takes 80% of calls and repeats arguments within sessions',
        evidence: [
          { source: 'logs', ref: 'get_order', detail: SHARE_DETAIL },
          { source: 'logs', ref: 'get_order', detail: REPEAT_DETAIL },
        ],
        suggestion: 'Cache get_order results per session, so agents stop fetching the same answer again.',
        related: [],
      },
    ]);
  });

  it.each(['healthy', 'chained-calls', 'confused-agent', 'slow-tool', 'unused-tool', 'usage-spike'])(
    'analyse_%sLog_returnsNoFindings',
    async (logs) => {
      expect(await analyse(await contextWithLogs(logs))).toEqual([]);
    },
  );

  it('analyse_windowUnderMinCalls_returnsNoFindings', async () => {
    const ctx = await contextWithLogs('overused-tool');

    expect(await analyse({ ...ctx, events: ctx.events.slice(0, 49) })).toEqual([]);
  });

  it('analyse_shareOnly_suggestsBatching', async () => {
    const [finding] = await analyse(await contextWithLogs('overused-tool'), { repeatRate: 0.6 });

    expect(finding).toEqual(
      expect.objectContaining({
        title: 'get_order takes 80% of calls',
        suggestion: 'Batch get_order lookups or page its results, so agents need fewer calls.',
      }),
    );
  });

  it.each<[string, Partial<AnalyserSettings<'overused-tools'>>, readonly string[]]>([
    ['Share', { share: 0.85 }, [REPEAT_DETAIL]],
    ['RepeatRate', { repeatRate: 0.6 }, ['80% of 200 calls (threshold 75%)']],
    ['ShareJustBelow', { share: 0.79, repeatRate: 0.6 }, ['80% of 200 calls (threshold 79%)']],
    ['MinCalls', { minCalls: 201 }, []],
  ])('analyse_custom%s_isRespected', async (_, thresholds, details) => {
    const findings = await analyse(await contextWithLogs('overused-tool'), thresholds);

    expect(findings.flatMap((f) => f.evidence.map((e) => e.detail))).toEqual(details);
  });
});

describe('overused-tools model step', () => {
  async function run(ctx: AdaptContext, response?: unknown) {
    const model = createFakeModel(response === undefined ? {} : { 'overused-tools': response });
    const deadLetters = createMemoryDeadLetterSink();
    const report = await runAdapt(ctx, { settings, analysers: [createOverusedToolsAnalyser(settings.analysers['overused-tools'])], clock, model, deadLetters });
    const prompt = model.callsFor('overused-tools')[0]?.messages.map((m) => m.text).join('\n') ?? '';
    return { report, deadLetters: deadLetters.deadLetters, prompt };
  }

  it('runAdapt_overusedToolWithValidResponse_keepsRuleFindingAndAddsModelFinding', async () => {
    const ctx = await contextWithLogs('overused-tool');
    const rules = await analyse(ctx);

    const { report } = await run(ctx, await loadLlmFixture('overused-tools', 'valid'));

    const target = { kind: 'tool', name: 'get_order' } as const;
    const modelId = findingId('overused-tools', target, 'model');
    expect(report.findings.filter((f) => f.method === 'rules')).toEqual(rules.map((f) => ({ ...f, method: 'rules', related: [modelId] })));
    expect(report.findings.filter((f) => f.method === 'model')).toEqual([
      expect.objectContaining({ id: modelId, target, title: 'Agents fetch the same order again and again in one session', related: [findingId('overused-tools', target)] }),
    ]);
  });

  it('runAdapt_healthyWithEmptyResponse_givesNoFindings', async () => {
    const { report, deadLetters } = await run(await contextWithLogs('healthy'));

    expect(report.findings).toEqual([]);
    expect(deadLetters).toEqual([]);
  });

  it('runAdapt_malformedResponse_keepsRuleFindingAndDeadLettersTheStep', async () => {
    const ctx = await contextWithLogs('overused-tool');

    const { report, deadLetters } = await run(ctx, await loadLlmFixture('overused-tools', 'malformed'));

    expect(report.findings.map((f) => f.method)).toEqual(['rules']);
    expect(deadLetters).toEqual([expect.objectContaining({ analyser: 'overused-tools' })]);
  });

  it('runAdapt_overusedTool_promptHoldsToolDefinitionsSignalsAndRuleFindings', async () => {
    const { prompt } = await run(await contextWithLogs('overused-tool'));

    expect(prompt).toMatch(/<data name="tools">\n.*"name":"get_order"/);
    expect(prompt).toMatch(/<data name="usage">\n.*"get_order":\{.*"calls":\d+/);
    expect(prompt).toMatch(/<data name="rule_findings">\n.*get_order/);
  });
});
