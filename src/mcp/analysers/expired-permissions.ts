import { findingId } from '../../shared/index.js';
import type { AnalyserSettings } from '../adapt-settings.js';
import type { Analyser } from '../analyser.js';
import type { RuleFinding } from '../finding.js';
import { isGrantExpired } from '../permission-file.js';

export function createExpiredPermissionsAnalyser({ urgency, confidence }: AnalyserSettings<'expired-permissions'>): Analyser {
  return {
    name: 'expired-permissions',
    category: 'security',
    appliesTo: (ctx) => ctx.permissions.grants.some((grant) => grant.expires !== undefined),
    analyse: (ctx, _signals, { clock }) => {
      const now = clock();
      const findings = ctx.permissions.grants.flatMap((grant, i): RuleFinding[] => {
        const { expires } = grant;
        if (expires === undefined || !isGrantExpired(grant, now)) return [];
        const expiredOn = expires.slice(0, 10);
        const target = { kind: 'grant', name: grant.userId } as const;
        return [
          {
            id: findingId('expired-permissions', target),
            analyser: 'expired-permissions',
            category: 'security',
            urgency,
            confidence,
            target,
            title: `Grant for ${grant.userId} expired on ${expiredOn}`,
            evidence: [{ source: 'permissions', ref: `grants[${i}].expires`, detail: `expired ${expiredOn}` }],
            suggestion: `Remove or renew the grant for ${grant.userId}.`,
            related: [],
          },
        ];
      });
      return Promise.resolve(findings);
    },
  };
}
