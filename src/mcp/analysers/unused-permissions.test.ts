import { describe, expect, it } from 'vitest';
import { unusedModel } from '../../../test/fake-model.js';
import { loadAdaptContextFixture, loadAdaptSettingsFixture } from '../../../test/fixtures.js';
import { type AdaptContext, computeSignals, findingId } from '../index.js';
import { createUnusedPermissionsAnalyser } from './unused-permissions.js';

const settings = await loadAdaptSettingsFixture();

const clock = () => new Date('2026-10-01T00:00:00.000Z');

const contextWith = (config: string, logs = 'healthy') => loadAdaptContextFixture({ mcp: 'healthy', config, logs });

const analyse = (ctx: AdaptContext) => createUnusedPermissionsAnalyser(settings.analysers['unused-permissions']).analyse(ctx, computeSignals(ctx.events), { clock, model: unusedModel() });

describe('unused-permissions', () => {
  it('analyse_grantForUserWithoutCalls_isMedium', async () => {
    expect(await analyse(await contextWith('unused-grant'))).toEqual([
      {
        id: findingId('unused-permissions', { kind: 'grant', name: 'bob' }),
        analyser: 'unused-permissions',
        category: 'security',
        urgency: 'medium',
        confidence: 0.9,
        target: { kind: 'grant', name: 'bob' },
        title: 'Grant for bob was not used in 30 days',
        evidence: [{ source: 'logs', ref: '2026-09-01T00:00:00Z..2026-09-30T23:59:59Z', detail: '0 calls in 30 days' }],
        suggestion: 'Remove the grant for bob if it is no longer needed.',
        related: [],
      },
    ]);
  });

  it('analyse_scopeForMissingTool_isLow', async () => {
    const ctx = await contextWith('healthy');
    const grants = [{ userId: 'alice', scopes: ['tools:get_order', 'tools:cancel_order', 'admin:read', 'tools:archive_order'] }];

    expect(await analyse({ ...ctx, permissions: { grants } })).toEqual([
      expect.objectContaining({
        urgency: 'low',
        confidence: 1,
        title: 'Grant for alice names tools that do not exist',
        evidence: [
          { source: 'permissions', ref: 'grants[0].scopes', detail: 'tools:cancel_order: no such tool' },
          { source: 'permissions', ref: 'grants[0].scopes', detail: 'tools:archive_order: no such tool' },
        ],
        suggestion: 'Remove tools:cancel_order and tools:archive_order from the grant for alice.',
      }),
    ]);
  });

  it('analyse_unusedGrantWithMissingTool_combinesBothRules', async () => {
    const ctx = await contextWith('healthy');
    const grants = [{ userId: 'bob', scopes: ['tools:cancel_order'] }];

    expect(await analyse({ ...ctx, permissions: { grants } })).toEqual([
      expect.objectContaining({
        urgency: 'medium',
        confidence: 0.9,
        evidence: [
          { source: 'logs', ref: '2026-09-01T00:00:00Z..2026-09-30T23:59:59Z', detail: '0 calls in 30 days' },
          { source: 'permissions', ref: 'grants[0].scopes', detail: 'tools:cancel_order: no such tool' },
        ],
      }),
    ]);
  });

  it.each([
    ['healthy', 'healthy'],
    ['healthy', 'unused-tool'],
    ['wildcard-grant', 'healthy'],
  ])('analyse_%sConfigWith%sLog_returnsNoFindings', async (config, logs) => {
    expect(await analyse(await contextWith(config, logs))).toEqual([]);
  });

  it('appliesTo_windowShorterThanMinWindowDays_returnsFalse', async () => {
    const ctx = await contextWith('unused-grant');
    const threeDays = { ...ctx, window: { from: '2026-09-01T00:00:00Z', to: '2026-09-04T00:00:00Z' } };

    expect(createUnusedPermissionsAnalyser(settings.analysers['unused-permissions']).appliesTo(threeDays)).toBe(false);
    expect(createUnusedPermissionsAnalyser({ ...settings.analysers['unused-permissions'], minWindowDays: 3 }).appliesTo(threeDays)).toBe(true);
  });
});
