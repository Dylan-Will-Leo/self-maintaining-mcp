import { describe, expect, it } from 'vitest';
import { unusedModel } from '../../../test/fake-model.js';
import { loadAdaptContextFixture, loadAdaptSettingsFixture } from '../../../test/fixtures.js';
import { type AdaptContext, computeSignals, findingId } from '../index.js';
import { createUnusedToolsAnalyser } from './unused-tools.js';

const settings = await loadAdaptSettingsFixture();

const clock = () => new Date('2026-10-01T00:00:00.000Z');

const contextWithLogs = (logs: string) => loadAdaptContextFixture({ mcp: 'healthy', config: 'healthy', logs });

const analyse = (ctx: AdaptContext, analyser = createUnusedToolsAnalyser(settings.analysers['unused-tools'])) =>
  analyser.analyse(ctx, computeSignals(ctx.events), { clock, model: unusedModel() });

describe('unused-tools', () => {
  it('analyse_unusedToolLog_flagsDeleteOrder', async () => {
    const ctx = await contextWithLogs('unused-tool');

    expect(await analyse(ctx)).toEqual([
      {
        id: findingId('unused-tools', { kind: 'tool', name: 'delete_order' }),
        analyser: 'unused-tools',
        category: 'optimisation',
        urgency: 'low',
        confidence: 0.9,
        target: { kind: 'tool', name: 'delete_order' },
        title: 'delete_order was not called in 30 days',
        evidence: [
          {
            source: 'logs',
            ref: '2026-09-01T00:00:00Z..2026-09-30T23:59:59Z',
            detail: `0 calls in 30 days, from ${ctx.events.length} calls to other tools`,
          },
        ],
        suggestion: 'Remove delete_order, or merge it into a related tool if it is still needed.',
        related: [],
      },
    ]);
  });

  it('analyse_healthyLog_returnsNoFindings', async () => {
    expect(await analyse(await contextWithLogs('healthy'))).toEqual([]);
  });

  it('analyse_windowUnder28Days_lowersConfidence', async () => {
    const ctx = await contextWithLogs('unused-tool');
    const shortWindow = { ...ctx, window: { from: '2026-09-10T00:00:00Z', to: '2026-09-20T00:00:00Z' } };

    expect(await analyse(shortWindow)).toEqual([expect.objectContaining({ confidence: 0.6 })]);
  });

  it('analyse_onlyDeniedCalls_countsToolAsUsed', async () => {
    const ctx = await contextWithLogs('unused-tool');
    const [someEvent] = ctx.events;
    if (someEvent === undefined) throw new Error('logs/unused-tool is empty');
    const denied = { ...someEvent, tool: 'delete_order', outcome: 'denied' as const };
    const withDenied = { ...ctx, events: [...ctx.events, denied] };

    expect(await analyse(withDenied)).toEqual([]);
  });

  it.each([
    ['ThreeDayWindow', { window: { from: '2026-09-01T00:00:00Z', to: '2026-09-04T00:00:00Z' } }],
    ['EmptyLog', { events: [] }],
  ])('appliesTo_%s_returnsFalse', async (_, overrides) => {
    const ctx = { ...(await contextWithLogs('unused-tool')), ...overrides };

    expect(createUnusedToolsAnalyser(settings.analysers['unused-tools']).appliesTo(ctx)).toBe(false);
  });

  it('appliesTo_customMinWindowDays_isRespected', async () => {
    const ctx = await contextWithLogs('unused-tool');
    const threeDays = { ...ctx, window: { from: '2026-09-01T00:00:00Z', to: '2026-09-04T00:00:00Z' } };

    expect(createUnusedToolsAnalyser({ ...settings.analysers['unused-tools'], minWindowDays: 3 }).appliesTo(threeDays)).toBe(true);
    expect(createUnusedToolsAnalyser({ ...settings.analysers['unused-tools'], minWindowDays: 31 }).appliesTo(ctx)).toBe(false);
  });
});
