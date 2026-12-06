import { findingId } from '../../shared/index.js';
import type { AnalyserSettings } from '../adapt-settings.js';
import type { Analyser } from '../analyser.js';
import type { RuleFinding } from '../finding.js';

type Shadow = { readonly server: string; readonly tool: string; readonly equal: boolean };

// Agents read names loosely, so get_order, Get-Order and getorder are one name.
const normalise = (name: string): string => name.toLowerCase().replace(/[_-]/g, '');

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) current.push(Math.min((previous[j] ?? 0) + 1, (current[j - 1] ?? 0) + 1, (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1)));
    previous = current;
  }
  return previous[b.length] ?? 0;
}

export function createToolShadowingAnalyser({ maxDistance, minLength, equalUrgency, nearUrgency, confidence }: AnalyserSettings<'tool-shadowing'>): Analyser {
  const shadows = (tool: string, servers: readonly { readonly name: string; readonly tools: readonly string[] }[]): Shadow[] =>
    servers.flatMap((server) =>
      server.tools.flatMap((theirs): Shadow[] => {
        const [a, b] = [normalise(tool), normalise(theirs)];
        if (a === b) return [{ server: server.name, tool: theirs, equal: true }];
        return Math.min(a.length, b.length) >= minLength && editDistance(a, b) <= maxDistance ? [{ server: server.name, tool: theirs, equal: false }] : [];
      }),
    );

  return {
    name: 'tool-shadowing',
    category: 'optimisation',
    appliesTo: (ctx) => ctx.neighbours !== undefined && ctx.tools.length > 0,
    analyse: (ctx) => {
      const servers = ctx.neighbours?.servers ?? [];
      return Promise.resolve(
        ctx.tools.flatMap((tool): RuleFinding[] => {
          const found = shadows(tool.name, servers);
          if (found.length === 0) return [];
          const equal = found.some((shadow) => shadow.equal);
          const target = { kind: 'tool', name: tool.name } as const;
          return [
            {
              id: findingId('tool-shadowing', target),
              analyser: 'tool-shadowing',
              category: 'optimisation',
              urgency: equal ? equalUrgency : nearUrgency,
              confidence,
              target,
              title: `${tool.name} has ${equal ? 'the same name as' : 'almost the same name as'} a tool on another server agents use`,
              evidence: found.map((shadow) => ({ source: 'config', ref: 'neighbours.yaml', detail: `${shadow.server} exposes ${shadow.tool}` })),
              suggestion: `Prefix the tool with the server name, such as ${ctx.config.name}_${tool.name}, so agents using both servers can tell them apart.`,
              related: [],
            },
          ];
        }),
      );
    },
  };
}
