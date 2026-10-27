import { describe, expect, it } from 'vitest';
import { unusedModel } from '../../../test/fake-model.js';
import { loadAdaptContextFixture, loadAdaptSettingsFixture } from '../../../test/fixtures.js';
import { type AdaptContext, computeSignals, findingId, type UsageEvent } from '../index.js';
import { grantCovers, isGrantExpired, type PermissionFile } from '../permission-file.js';
import { createMiddlewareAuditAnalyser, hasValidGrant } from './middleware-audit.js';

const settings = await loadAdaptSettingsFixture();

const clock = () => new Date('2026-10-01T00:00:00.000Z');

const contextWithConfig = (config: string) => loadAdaptContextFixture({ mcp: 'healthy', config, logs: 'healthy' });

const analyse = (ctx: AdaptContext) => createMiddlewareAuditAnalyser(settings.analysers['middleware-audit']).analyse(ctx, computeSignals(ctx.events), { clock, model: unusedModel() });

const CONFIG_FIXTURES = ['healthy', 'expired-grant', 'wildcard-grant', 'unused-grant', 'weak-api-keys', 'exposed-transport', 'no-rate-limit'];

const middlewareTarget = { kind: 'middleware', name: 'withUsage' } as const;

describe('middleware-audit', () => {
  it('analyse_expiredGrantWithHealthyLogs_flagsCallsAcceptedWithoutAGrant', async () => {
    expect(await analyse(await contextWithConfig('expired-grant'))).toEqual([
      {
        id: findingId('middleware-audit', middlewareTarget),
        analyser: 'middleware-audit',
        category: 'security',
        urgency: 'critical',
        confidence: 1,
        target: middlewareTarget,
        title: '130 calls were accepted with no valid grant',
        evidence: [
          { source: 'logs', ref: '2026-09-01T14:00:00.000Z..2026-09-26T14:20:00.000Z', detail: 'alice: 23 create_refund calls accepted with no valid grant' },
          { source: 'logs', ref: '2026-09-01T15:23:52.000Z..2026-09-19T17:49:29.000Z', detail: 'alice: 12 delete_order calls accepted with no valid grant' },
          { source: 'logs', ref: '2026-09-01T14:11:02.000Z..2026-09-27T12:30:49.000Z', detail: 'alice: 21 get_order calls accepted with no valid grant' },
          { source: 'logs', ref: '2026-09-01T14:01:32.000Z..2026-09-27T12:24:38.000Z', detail: 'alice: 74 list_orders calls accepted with no valid grant' },
        ],
        suggestion: 'Check that withUsage wraps the server, and that it enforces this permission file.',
        related: [],
      },
    ]);
  });

  it('analyse_noRateLimit_isHigh', async () => {
    const target = { kind: 'config', name: 'rateLimit' } as const;

    expect(await analyse(await contextWithConfig('no-rate-limit'))).toEqual([
      {
        id: findingId('middleware-audit', target),
        analyser: 'middleware-audit',
        category: 'security',
        urgency: 'high',
        confidence: 1,
        target,
        title: 'No rate limit is set',
        evidence: [{ source: 'config', ref: 'server.yaml rateLimit', detail: 'no per-user rate limit' }],
        suggestion: 'Set rateLimit.perUserPerMinute, so one caller cannot flood the server.',
        related: [],
      },
    ]);
  });

  it('analyse_healthy_returnsNoFindings', async () => {
    expect(await analyse(await contextWithConfig('healthy'))).toEqual([]);
  });

  it('analyse_anonymousOkCall_isFlagged', async () => {
    const ctx = await contextWithConfig('healthy');
    const [event] = ctx.events;
    if (event === undefined) throw new Error('logs/healthy is empty');

    const [finding] = await analyse({ ...ctx, events: [{ ...event, userId: 'anonymous' }] });

    expect(finding?.evidence.map((e) => e.detail)).toEqual([`anonymous: 1 ${event.tool} calls accepted with no valid grant`]);
  });

  it.each<[string, UsageEvent['outcome']]>([
    ['denied', 'denied'],
    ['error', 'error'],
  ])('analyse_%sCallsWithoutAGrant_areNotCounted', async (_, outcome) => {
    const ctx = await contextWithConfig('expired-grant');
    const events = ctx.events.map((e) => (e.userId === 'alice' ? { ...e, outcome } : e));

    expect(await analyse({ ...ctx, events })).toEqual([]);
  });

  it('analyse_callBeforeGrantExpired_isNotFlagged', async () => {
    const ctx = await contextWithConfig('healthy');
    const permissions: PermissionFile = {
      grants: [{ userId: 'alice', scopes: ['tools:*'], expires: '2026-09-15T00:00:00.000Z' }, ...ctx.permissions.grants.slice(1)],
    };
    const events = ctx.events.filter((e) => e.userId !== 'alice' || e.ts < '2026-09-15T00:00:00.000Z');

    expect(await analyse({ ...ctx, permissions, events })).toEqual([]);
  });

  it.each(CONFIG_FIXTURES)('hasValidGrant_%sConfig_agreesWithPermissionFileRules', async (config) => {
    const { permissions, events } = await contextWithConfig(config);
    const sharedRule = (e: UsageEvent) =>
      permissions.grants.some((g) => g.userId === e.userId && !isGrantExpired(g, new Date(e.ts)) && grantCovers(g, e.tool));

    expect(events.map((e) => hasValidGrant(permissions, e))).toEqual(events.map(sharedRule));
  });
});
