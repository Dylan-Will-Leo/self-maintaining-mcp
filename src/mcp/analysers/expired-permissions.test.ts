import { describe, expect, it } from 'vitest';
import { loadAdaptContextFixture } from '../../../test/fixtures.js';
import { type AdaptContext, computeSignals, findingId } from '../index.js';
import { createExpiredPermissionsAnalyser } from './expired-permissions.js';

const clock = () => new Date('2026-10-01T00:00:00.000Z');

const contextWithConfig = (config: string) => loadAdaptContextFixture({ mcp: 'healthy', config, logs: 'healthy' });

const analyse = (ctx: AdaptContext) => createExpiredPermissionsAnalyser().analyse(ctx, computeSignals(ctx.events), { clock });

describe('expired-permissions', () => {
  it('analyse_expiredGrantStillAccepted_isCritical', async () => {
    expect(await analyse(await contextWithConfig('expired-grant'))).toEqual([
      {
        id: findingId('expired-permissions', { kind: 'grant', name: 'alice' }),
        analyser: 'expired-permissions',
        category: 'security',
        urgency: 'critical',
        confidence: 1,
        target: { kind: 'grant', name: 'alice' },
        title: 'Grant for alice expired on 2026-08-01 but calls are still accepted',
        evidence: [
          { source: 'permissions', ref: 'grants[0].expires', detail: 'expired 2026-08-01' },
          { source: 'logs', ref: '2026-09-01T14:00:00.000Z..2026-09-27T12:30:49.000Z', detail: '130 calls accepted after expiry' },
        ],
        suggestion: 'Remove or renew the grant for alice. Check that withUsage wraps every tool, because calls were accepted after expiry.',
        related: [],
      },
    ]);
  });

  it('analyse_expiredGrantWithoutCalls_isMedium', async () => {
    const ctx = await contextWithConfig('expired-grant');
    const withoutAlice = { ...ctx, events: ctx.events.filter((e) => e.userId !== 'alice') };

    expect(await analyse(withoutAlice)).toEqual([
      expect.objectContaining({
        urgency: 'medium',
        title: 'Grant for alice expired on 2026-08-01',
        evidence: [{ source: 'permissions', ref: 'grants[0].expires', detail: 'expired 2026-08-01' }],
        suggestion: 'Remove or renew the grant for alice.',
      }),
    ]);
  });

  it('analyse_onlyDeniedCallsAfterExpiry_isMedium', async () => {
    const ctx = await contextWithConfig('expired-grant');
    const denied = ctx.events.map((e) => (e.userId === 'alice' ? { ...e, outcome: 'denied' as const } : e));

    expect(await analyse({ ...ctx, events: denied })).toEqual([expect.objectContaining({ urgency: 'medium' })]);
  });

  it('analyse_healthyConfig_returnsNoFindings', async () => {
    expect(await analyse(await contextWithConfig('healthy'))).toEqual([]);
  });

  it('analyse_grantExpiringAfterClock_returnsNoFindings', async () => {
    const ctx = await contextWithConfig('healthy');
    const future = { grants: [{ userId: 'alice', scopes: ['tools:get_order'], expires: '2026-10-02T00:00:00Z' }] };

    expect(await analyse({ ...ctx, permissions: future })).toEqual([]);
  });

  it('analyse_timestampsEqualToExpiry_grantIsExpiredButCallIsNotAfterExpiry', async () => {
    const ctx = await contextWithConfig('healthy');
    const [someEvent] = ctx.events;
    if (someEvent === undefined) throw new Error('logs/healthy is empty');
    const grants = [
      { userId: 'alice', scopes: ['tools:get_order'], expires: '2026-10-01T00:00:00.000Z' },
      { userId: 'bob', scopes: ['tools:get_order'], expires: '2026-09-15T00:00:00.000Z' },
    ];
    const events = [{ ...someEvent, userId: 'bob', ts: '2026-09-15T00:00:00.000Z' }];

    expect(await analyse({ ...ctx, permissions: { grants }, events })).toEqual([
      expect.objectContaining({ target: { kind: 'grant', name: 'alice' }, urgency: 'medium' }),
      expect.objectContaining({ target: { kind: 'grant', name: 'bob' }, urgency: 'medium' }),
    ]);
  });

  it.each([
    ['healthy', false],
    ['expired-grant', true],
  ])('appliesTo_%sConfig_returns%s', async (config, expected) => {
    expect(createExpiredPermissionsAnalyser().appliesTo(await contextWithConfig(config))).toBe(expected);
  });
});
