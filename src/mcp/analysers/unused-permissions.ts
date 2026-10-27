import { type Evidence, findingId } from '../../shared/index.js';
import type { AnalyserSettings } from '../adapt-settings.js';
import type { Analyser } from '../analyser.js';
import type { RuleFinding } from '../finding.js';
import { scopedTool } from '../permission-file.js';
import { listPhrase } from './list-phrase.js';
import { windowDays, windowRef } from './window.js';

export function createUnusedPermissionsAnalyser({
  minWindowDays,
  unusedUrgency,
  unusedConfidence,
  missingToolUrgency,
  missingToolConfidence,
}: AnalyserSettings<'unused-permissions'>): Analyser {
  return {
    name: 'unused-permissions',
    category: 'security',
    appliesTo: (ctx) => windowDays(ctx.window) >= minWindowDays,
    analyse: (ctx, signals) => {
      const days = Math.round(windowDays(ctx.window));
      const toolNames = new Set(ctx.tools.map((t) => t.name));

      const findings = ctx.permissions.grants.flatMap((grant, i): RuleFinding[] => {
        const isUnused = !signals.users.has(grant.userId);
        const missingScopes = grant.scopes.filter((scope) => {
          const tool = scopedTool(scope);
          return tool !== undefined && !toolNames.has(tool);
        });
        if (!isUnused && missingScopes.length === 0) return [];

        const evidence: Evidence[] = missingScopes.map((scope) => ({
          source: 'permissions',
          ref: `grants[${i}].scopes`,
          detail: `${scope}: no such tool`,
        }));
        if (isUnused) evidence.unshift({ source: 'logs', ref: windowRef(ctx.window), detail: `0 calls in ${days} days` });
        const target = { kind: 'grant', name: grant.userId } as const;
        return [
          {
            id: findingId('unused-permissions', target),
            analyser: 'unused-permissions',
            category: 'security',
            urgency: isUnused ? unusedUrgency : missingToolUrgency,
            confidence: isUnused ? unusedConfidence : missingToolConfidence,
            target,
            title: isUnused
              ? `Grant for ${grant.userId} was not used in ${days} days`
              : `Grant for ${grant.userId} names tools that do not exist`,
            evidence,
            suggestion: isUnused
              ? `Remove the grant for ${grant.userId} if it is no longer needed.`
              : `Remove ${listPhrase(missingScopes)} from the grant for ${grant.userId}.`,
            related: [],
          },
        ];
      });
      return Promise.resolve(findings);
    },
  };
}
