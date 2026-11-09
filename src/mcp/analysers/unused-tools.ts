import { findingId } from '../../shared/index.js';
import type { AnalyserSettings } from '../adapt-settings.js';
import type { Analyser } from '../analyser.js';
import type { RuleFinding } from '../finding.js';
import { windowDays, windowRef } from './window.js';

export function createUnusedToolsAnalyser({
  minWindowDays,
  confidentWindowDays,
  urgency,
  confidence,
  shortWindowConfidence,
}: AnalyserSettings<'unused-tools'>): Analyser {
  return {
    name: 'unused-tools',
    category: 'optimisation',
    appliesTo: (ctx) => windowDays(ctx.window) >= minWindowDays && ctx.events.length > 0,
    analyse: (ctx, signals) => {
      const days = windowDays(ctx.window);
      const findings = ctx.tools
        // Denied calls count: someone tried to use the tool.
        .filter((tool) => (signals.tools.get(tool.name)?.calls ?? 0) === 0)
        .map((tool): RuleFinding => {
          const target = { kind: 'tool', name: tool.name } as const;
          return {
            id: findingId('unused-tools', target),
            analyser: 'unused-tools',
            category: 'optimisation',
            urgency,
            confidence: days >= confidentWindowDays ? confidence : shortWindowConfidence,
            target,
            title: `${tool.name} was not called in ${Math.round(days)} days`,
            evidence: [
              {
                source: 'logs',
                ref: windowRef(ctx.window),
                detail: `0 calls in ${Math.round(days)} days, from ${ctx.events.length} calls to other tools`,
              },
            ],
            suggestion: `Remove ${tool.name}, or merge it into a related tool if it is still needed.`,
            related: [],
          };
        });
      return Promise.resolve(findings);
    },
  };
}
