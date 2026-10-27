import { type Evidence, findingId } from '../../shared/index.js';
import type { AnalyserSettings } from '../adapt-settings.js';
import type { Analyser } from '../analyser.js';
import type { RuleFinding } from '../finding.js';
import type { PermissionFile } from '../permission-file.js';
import type { UsageEvent } from '../usage-event.js';

export function createMiddlewareAuditAnalyser(settings: AnalyserSettings<'middleware-audit'>): Analyser {
  return {
    name: 'middleware-audit',
    category: 'security',
    appliesTo: () => true,
    analyse: (ctx) => {
      const ungranted = ctx.events.filter((e) => e.outcome === 'ok' && !hasValidGrant(ctx.permissions, e));
      return Promise.resolve([
        ...(ungranted.length > 0 ? [acceptedWithoutGrant(ungranted, settings)] : []),
        ...(ctx.config.rateLimit === undefined ? [noRateLimit(settings)] : []),
      ]);
    },
  };
}

// Deliberately not grantCovers or isGrantExpired: if the audit shared withUsage's rules, a bug in them would hide itself.
export const hasValidGrant = (permissions: PermissionFile, event: UsageEvent): boolean =>
  permissions.grants.some(
    (grant) =>
      grant.userId === event.userId &&
      (grant.expires === undefined || Date.parse(event.ts) < Date.parse(grant.expires)) &&
      (grant.scopes.includes('tools:*') || grant.scopes.includes(`tools:${event.tool}`)),
  );

function acceptedWithoutGrant(events: readonly UsageEvent[], { noGrantUrgency, confidence }: AnalyserSettings<'middleware-audit'>): RuleFinding {
  const groups = new Map<string, { readonly userId: string; readonly tool: string; readonly timestamps: string[] }>();
  for (const { userId, tool, ts } of events) {
    const key = `${userId}\u0000${tool}`;
    const group = groups.get(key) ?? { userId, tool, timestamps: [] };
    group.timestamps.push(ts);
    groups.set(key, group);
  }
  const evidence = [...groups.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, { userId, tool, timestamps }]): Evidence => {
      const sorted = [...timestamps].sort();
      return {
        source: 'logs',
        ref: `${sorted[0] ?? ''}..${sorted.at(-1) ?? ''}`,
        detail: `${userId}: ${sorted.length} ${tool} calls accepted with no valid grant`,
      };
    });
  const target = { kind: 'middleware', name: 'withUsage' } as const;
  return {
    id: findingId('middleware-audit', target),
    analyser: 'middleware-audit',
    category: 'security',
    urgency: noGrantUrgency,
    confidence,
    target,
    title: `${events.length} calls were accepted with no valid grant`,
    evidence,
    suggestion: 'Check that withUsage wraps the server, and that it enforces this permission file.',
    related: [],
  };
}

function noRateLimit({ noRateLimitUrgency, confidence }: AnalyserSettings<'middleware-audit'>): RuleFinding {
  const target = { kind: 'config', name: 'rateLimit' } as const;
  return {
    id: findingId('middleware-audit', target),
    analyser: 'middleware-audit',
    category: 'security',
    urgency: noRateLimitUrgency,
    confidence,
    target,
    title: 'No rate limit is set',
    evidence: [{ source: 'config', ref: 'server.yaml rateLimit', detail: 'no per-user rate limit' }],
    suggestion: 'Set rateLimit.perUserPerMinute, so one caller cannot flood the server.',
    related: [],
  };
}
