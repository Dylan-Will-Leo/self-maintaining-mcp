import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { type Evidence, findingId } from '../../shared/index.js';
import type { AnalyserSettings } from '../adapt-settings.js';
import type { Analyser } from '../analyser.js';
import type { RuleFinding } from '../finding.js';
import { grantCovers, toolScope, WILDCARD_SCOPE } from '../permission-file.js';
import { listPhrase } from './list-phrase.js';

export function createDangerousPermissionsAnalyser({
  wildcardUrgency,
  onlyReadsUrgency,
  confidence,
}: AnalyserSettings<'dangerous-permissions'>): Analyser {
  return {
    name: 'dangerous-permissions',
    category: 'security',
    appliesTo: () => true,
    analyse: (ctx, signals) => {
      const toolNames = new Set(ctx.tools.map((t) => t.name));
      // Fail closed: a tool without annotations counts as a write tool.
      const readOnlyTools = new Set(ctx.tools.filter((t) => t.annotations?.readOnlyHint === true).map((t) => t.name));
      const writeTools = ctx.tools.filter((t) => !readOnlyTools.has(t.name));
      const destructiveTools = ctx.tools.filter((t) => t.annotations?.destructiveHint === true);

      const findings = ctx.permissions.grants.flatMap((grant, i): RuleFinding[] => {
        const user = signals.users.get(grant.userId);
        const usedScopes = (user?.tools ?? []).filter((tool) => toolNames.has(tool)).map(toolScope);
        const hasWildcard = grant.scopes.includes(WILDCARD_SCOPE);
        // A user with no calls belongs to unused-permissions.
        const onlyReads =
          user !== undefined &&
          user.calls > 0 &&
          user.tools.every((tool) => readOnlyTools.has(tool)) &&
          writeTools.some((tool) => grantCovers(grant, tool.name));
        if (!hasWildcard && !onlyReads) return [];

        const evidence: Evidence[] = [];
        if (hasWildcard) {
          evidence.push({ source: 'permissions', ref: `grants[${i}].scopes`, detail: wildcardDetail(ctx.tools, destructiveTools) });
        }
        if (onlyReads) {
          evidence.push({ source: 'logs', ref: grant.userId, detail: `0 of ${user.calls} calls to write tools` });
        }
        const target = { kind: 'grant', name: grant.userId } as const;
        return [
          {
            id: findingId('dangerous-permissions', target),
            analyser: 'dangerous-permissions',
            category: 'security',
            urgency: hasWildcard ? wildcardUrgency : onlyReadsUrgency,
            confidence,
            target,
            title: hasWildcard
              ? `${grant.userId} has the wildcard scope ${WILDCARD_SCOPE}${onlyReads ? ' but only reads' : ''}`
              : `${grant.userId} can call write tools but only reads`,
            evidence,
            suggestion: !hasWildcard
              ? `Reduce the scopes of ${grant.userId} to ${listPhrase(usedScopes)}.`
              : usedScopes.length > 0
                ? `Replace ${WILDCARD_SCOPE} with ${listPhrase(usedScopes)}.`
                : `Replace ${WILDCARD_SCOPE} with scopes for only the tools ${grant.userId} needs.`,
            related: [],
          },
        ];
      });
      return Promise.resolve(findings);
    },
  };
}

function wildcardDetail(tools: readonly Tool[], destructiveTools: readonly Tool[]): string {
  const covers = `${WILDCARD_SCOPE} covers ${tools.length} tools`;
  return destructiveTools.length === 0
    ? covers
    : `${covers}, including destructive ${listPhrase(destructiveTools.map((t) => t.name))}`;
}
