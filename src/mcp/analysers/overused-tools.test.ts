import { describe, expect, it } from 'vitest';
import { unusedModel } from '../../../test/fake-model.js';
import { loadAdaptContextFixture } from '../../../test/fixtures.js';
import { type AdaptContext, computeSignals, findingId } from '../index.js';
import { createOverusedToolsAnalyser, type OverusedToolsThresholds } from './overused-tools.js';

const clock = () => new Date('2026-10-01T00:00:00.000Z');

const contextWithLogs = (logs: string) => loadAdaptContextFixture({ mcp: 'healthy', config: 'healthy', logs });

const analyse = (ctx: AdaptContext, thresholds?: OverusedToolsThresholds) =>
  createOverusedToolsAnalyser(thresholds).analyse(ctx, computeSignals(ctx.events), { clock, model: unusedModel() });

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

  it.each<[string, OverusedToolsThresholds, readonly string[]]>([
    ['Share', { share: 0.85 }, [REPEAT_DETAIL]],
    ['RepeatRate', { repeatRate: 0.6 }, ['80% of 200 calls (threshold 75%)']],
    ['ShareJustBelow', { share: 0.79, repeatRate: 0.6 }, ['80% of 200 calls (threshold 79%)']],
    ['MinCalls', { minCalls: 201 }, []],
  ])('analyse_custom%s_isRespected', async (_, thresholds, details) => {
    const findings = await analyse(await contextWithLogs('overused-tool'), thresholds);

    expect(findings.flatMap((f) => f.evidence.map((e) => e.detail))).toEqual(details);
  });
});
