import { describe, expect, it } from 'vitest';
import { unusedModel } from '../../../test/fake-model.js';
import { loadAdaptContextFixture, loadAdaptSettingsFixture } from '../../../test/fixtures.js';
import { type AdaptContext, type AnalyserSettings, computeSignals, findingId } from '../index.js';
import { createContextFootprintAnalyser } from './context-footprint.js';

const settings = await loadAdaptSettingsFixture();

const clock = () => new Date('2026-10-01T00:00:00.000Z');

const contextWithMcp = (mcp: string) => loadAdaptContextFixture({ mcp, config: 'healthy', logs: 'healthy' });

const analyse = (ctx: AdaptContext, thresholds?: Partial<AnalyserSettings<'context-footprint'>>) =>
  createContextFootprintAnalyser({ ...settings.analysers['context-footprint'], ...thresholds }).analyse(ctx, computeSignals(ctx.events), { clock, model: unusedModel() });

const details = (findings: Awaited<ReturnType<typeof analyse>>) => findings.map((f) => [f.target.name, f.evidence.map((e) => e.detail)]);

describe('context-footprint', () => {
  it('analyse_longDescription_flagsGetOrderDefinition', async () => {
    const findings = await analyse(await contextWithMcp('long-description'));

    expect(findings).toEqual([
      {
        id: findingId('context-footprint', { kind: 'tool', name: 'get_order' }),
        analyser: 'context-footprint',
        category: 'optimisation',
        urgency: 'medium',
        confidence: 0.9,
        target: { kind: 'tool', name: 'get_order' },
        title: 'get_order takes too much of an agent context',
        evidence: [{ source: 'tools', ref: 'get_order', detail: expect.stringMatching(/^get_order definition is \d{4} bytes \(threshold 2000\)$/) }],
        suggestion: 'Trim the get_order description to what an agent needs to pick and call it.',
        related: [],
      },
    ]);
  });

  it('analyse_healthy_returnsNoFindings', async () => {
    expect(await analyse(await contextWithMcp('healthy'))).toEqual([]);
  });

  it('analyse_toolListOverThreshold_flagsServer', async () => {
    const findings = await analyse(await contextWithMcp('healthy'), { maxToolListBytes: 1500 });

    expect(findings).toEqual([
      expect.objectContaining({
        id: findingId('context-footprint', { kind: 'server', name: 'orders' }),
        target: { kind: 'server', name: 'orders' },
        title: 'The orders tool list takes too much of an agent context',
        evidence: [{ source: 'tools', ref: 'tools/list', detail: '4 tools, 1522 bytes (threshold 1500)' }],
        suggestion: 'Trim tool descriptions, or merge or remove tools agents rarely need.',
      }),
    ]);
  });

  it('analyse_outputOverThreshold_flagsTool', async () => {
    const findings = await analyse(await contextWithMcp('healthy'), { maxOutputBytes: 300 });

    expect(findings).toEqual([
      expect.objectContaining({
        target: { kind: 'tool', name: 'list_orders' },
        evidence: [{ source: 'logs', ref: 'list_orders', detail: 'p95 output 349 bytes over 122 calls (threshold 300)' }],
        suggestion: 'Page or trim list_orders results, so each call returns less.',
      }),
    ]);
  });

  it('analyse_definitionAndOutputOnOneTool_givesOneFindingWithBoth', async () => {
    const findings = await analyse(await contextWithMcp('long-description'), { maxOutputBytes: 100 });

    expect(details(findings).find(([name]) => name === 'get_order')).toEqual([
      'get_order',
      [expect.stringMatching(/^get_order definition is/), 'p95 output 143 bytes over 34 calls (threshold 100)'],
    ]);
  });

  it('analyse_toolUnderMinCalls_isNotFlaggedForOutput', async () => {
    const findings = await analyse(await contextWithMcp('healthy'), { maxOutputBytes: 50 });

    expect(findings.map((f) => f.target.name)).toEqual(['get_order', 'list_orders', 'create_refund']);
  });
});
