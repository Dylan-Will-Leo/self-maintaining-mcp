import type { Analyser } from '../analyser.js';
import type { Evidence, Finding } from '../finding.js';
import { findingId } from '../finding-id.js';
import { isGrantExpired } from '../permission-file.js';

export function createExpiredPermissionsAnalyser(): Analyser {
  return {
    name: 'expired-permissions',
    category: 'security',
    appliesTo: (ctx) => ctx.permissions.grants.some((grant) => grant.expires !== undefined),
    analyse: (ctx, _signals, { clock }) => {
      const now = clock();
      const findings = ctx.permissions.grants.flatMap((grant, i): Finding[] => {
        const { expires } = grant;
        if (expires === undefined || !isGrantExpired(grant, now)) return [];
        const expiresMs = Date.parse(expires);

        const acceptedAfterExpiry = ctx.events
          .filter((e) => e.userId === grant.userId && e.outcome === 'ok' && Date.parse(e.ts) > expiresMs)
          .map((e) => e.ts)
          .sort();
        const isAccepted = acceptedAfterExpiry.length > 0;
        const expiredOn = expires.slice(0, 10);
        const evidence: Evidence[] = [{ source: 'permissions', ref: `grants[${i}].expires`, detail: `expired ${expiredOn}` }];
        if (isAccepted) {
          evidence.push({
            source: 'logs',
            ref: `${acceptedAfterExpiry[0] ?? ''}..${acceptedAfterExpiry.at(-1) ?? ''}`,
            detail: `${acceptedAfterExpiry.length} calls accepted after expiry`,
          });
        }
        const target = { kind: 'grant', name: grant.userId } as const;
        return [
          {
            id: findingId('expired-permissions', target),
            analyser: 'expired-permissions',
            category: 'security',
            urgency: isAccepted ? 'critical' : 'medium',
            confidence: 1,
            target,
            title: `Grant for ${grant.userId} expired on ${expiredOn}${isAccepted ? ' but calls are still accepted' : ''}`,
            evidence,
            suggestion: `Remove or renew the grant for ${grant.userId}.${
              isAccepted ? ' Check that withUsage wraps every tool, because calls were accepted after expiry.' : ''
            }`,
            related: [],
          },
        ];
      });
      return Promise.resolve(findings);
    },
  };
}
