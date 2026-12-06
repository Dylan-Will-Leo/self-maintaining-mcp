import { describe, expect, it } from 'vitest';
import { unusedModel } from '../../../test/fake-model.js';
import { loadAdaptContextFixture, loadAdaptSettingsFixture, loadNeighboursFixture } from '../../../test/fixtures.js';
import { type AdaptContext, computeSignals, createMemoryDeadLetterSink, findingId, type Neighbours, runAdapt } from '../index.js';
import { createToolShadowingAnalyser } from './tool-shadowing.js';

const settings = await loadAdaptSettingsFixture();
const clock = () => new Date('2026-10-01T00:00:00.000Z');
const analyser = createToolShadowingAnalyser(settings.analysers['tool-shadowing']);

const healthy = () => loadAdaptContextFixture({ mcp: 'healthy', config: 'healthy', logs: 'healthy' });
const withNeighbours = async (neighbours: Neighbours): Promise<AdaptContext> => ({ ...(await healthy()), neighbours });
const analyse = (ctx: AdaptContext) => analyser.analyse(ctx, computeSignals(ctx.events), { clock, model: unusedModel() });

describe('tool-shadowing', () => {
  it('analyse_neighboursFixture_flagsTheEqualNameMediumAndTheNearNameLow', async () => {
    const ctx = await withNeighbours(await loadNeighboursFixture('neighbours'));

    expect(await analyse(ctx)).toEqual([
      {
        id: findingId('tool-shadowing', { kind: 'tool', name: 'get_order' }),
        analyser: 'tool-shadowing',
        category: 'optimisation',
        urgency: 'medium',
        confidence: 0.9,
        target: { kind: 'tool', name: 'get_order' },
        title: 'get_order has the same name as a tool on another server agents use',
        evidence: [{ source: 'config', ref: 'neighbours.yaml', detail: 'billing-mcp exposes get_order' }],
        suggestion: 'Prefix the tool with the server name, such as orders_get_order, so agents using both servers can tell them apart.',
        related: [],
      },
      {
        id: findingId('tool-shadowing', { kind: 'tool', name: 'list_orders' }),
        analyser: 'tool-shadowing',
        category: 'optimisation',
        urgency: 'low',
        confidence: 0.9,
        target: { kind: 'tool', name: 'list_orders' },
        title: 'list_orders has almost the same name as a tool on another server agents use',
        evidence: [{ source: 'config', ref: 'neighbours.yaml', detail: 'shipping-mcp exposes list_order' }],
        suggestion: 'Prefix the tool with the server name, such as orders_list_orders, so agents using both servers can tell them apart.',
        related: [],
      },
    ]);
  });

  it.each<[string, string, string | undefined]>([
    ['differentCaseAndSeparators', 'Get-Order', 'medium'],
    ['twoEditsAway', 'list_ordrs_x', undefined],
    ['unrelated', 'track_parcel', undefined],
  ])('analyse_neighbourTool %s_flagsOnlyWhenCloseEnough', async (_, tool, urgency) => {
    const findings = await analyse(await withNeighbours({ servers: [{ name: 'other-mcp', tools: [tool] }] }));

    expect(findings.map((finding) => finding.urgency)).toEqual(urgency === undefined ? [] : [urgency]);
  });

  it('analyse_nearNamesShorterThanMinLength_flagsNothing', async () => {
    const ctx = await withNeighbours({ servers: [{ name: 'other-mcp', tools: ['item'] }] });
    const [tool] = ctx.tools;
    if (tool === undefined) throw new Error('mcp/healthy has no tools');

    expect(await analyse({ ...ctx, tools: [{ ...tool, name: 'items' }] })).toEqual([]);
  });

  it('runAdapt_noNeighboursFile_skipsAnalyserAsNotApplying', async () => {
    const report = await runAdapt(await healthy(), { settings, analysers: [analyser], clock, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() });

    expect(report.skipped).toEqual([{ analyser: 'tool-shadowing', reason: 'does not apply' }]);
    expect(report.findings).toEqual([]);
  });
});
