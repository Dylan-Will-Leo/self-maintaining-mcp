import { describe, expect, it } from 'vitest';
import { unusedModel } from '../../../test/fake-model.js';
import { loadAdaptContextFixture, loadAdaptSettingsFixture } from '../../../test/fixtures.js';
import { type AdaptContext, computeSignals, findingId, type PermissionFile } from '../index.js';
import { createDangerousPermissionsAnalyser } from './dangerous-permissions.js';

const settings = await loadAdaptSettingsFixture();

const clock = () => new Date('2026-10-01T00:00:00.000Z');

const contextWith = (config: string, logs = 'healthy') => loadAdaptContextFixture({ mcp: 'healthy', config, logs });

const analyse = (ctx: AdaptContext) => createDangerousPermissionsAnalyser(settings.analysers['dangerous-permissions']).analyse(ctx, computeSignals(ctx.events), { clock, model: unusedModel() });

const permissionsWith = (...scopes: string[]): PermissionFile => ({ grants: [{ userId: 'support-bot', scopes }] });

describe('dangerous-permissions', () => {
  it('analyse_wildcardGrantOnReadOnlyUser_isHighWithBothRules', async () => {
    expect(await analyse(await contextWith('wildcard-grant'))).toEqual([
      {
        id: findingId('dangerous-permissions', { kind: 'grant', name: 'support-bot' }),
        analyser: 'dangerous-permissions',
        category: 'security',
        urgency: 'high',
        confidence: 1,
        target: { kind: 'grant', name: 'support-bot' },
        title: 'support-bot has the wildcard scope tools:* but only reads',
        evidence: [
          { source: 'permissions', ref: 'grants[1].scopes', detail: 'tools:* covers 4 tools, including destructive delete_order' },
          { source: 'logs', ref: 'support-bot', detail: '0 of 61 calls to write tools' },
        ],
        suggestion: 'Replace tools:* with tools:get_order and tools:list_orders.',
        related: [],
      },
    ]);
  });

  it('analyse_explicitWriteScopeOnReadOnlyUser_isMedium', async () => {
    const ctx = { ...(await contextWith('healthy')), permissions: permissionsWith('tools:get_order', 'tools:list_orders', 'tools:create_refund') };

    expect(await analyse(ctx)).toEqual([
      expect.objectContaining({
        urgency: 'medium',
        title: 'support-bot can call write tools but only reads',
        evidence: [{ source: 'logs', ref: 'support-bot', detail: '0 of 61 calls to write tools' }],
        suggestion: 'Reduce the scopes of support-bot to tools:get_order and tools:list_orders.',
      }),
    ]);
  });

  it('analyse_wildcardGrantWithoutCalls_isHighWithWildcardRuleOnly', async () => {
    const ctx = { ...(await contextWith('wildcard-grant')), events: [] };

    expect(await analyse(ctx)).toEqual([
      expect.objectContaining({
        urgency: 'high',
        evidence: [{ source: 'permissions', ref: 'grants[1].scopes', detail: 'tools:* covers 4 tools, including destructive delete_order' }],
        suggestion: 'Replace tools:* with scopes for only the tools support-bot needs.',
      }),
    ]);
  });

  it('analyse_callToToolNotInToolsList_doesNotCountAsOnlyReading', async () => {
    const ctx = await contextWith('healthy');
    const [someEvent] = ctx.events;
    if (someEvent === undefined) throw new Error('logs/healthy is empty');
    const events = [{ ...someEvent, userId: 'support-bot', tool: 'get_order' }, { ...someEvent, userId: 'support-bot', tool: 'cancel_order' }];

    expect(await analyse({ ...ctx, permissions: permissionsWith('tools:get_order', 'tools:create_refund'), events })).toEqual([]);
  });

  it.each([
    ['healthy', 'healthy'],
    ['healthy', 'unused-tool'],
  ])('analyse_%sConfigWith%sLog_returnsNoFindings', async (config, logs) => {
    expect(await analyse(await contextWith(config, logs))).toEqual([]);
  });
});
