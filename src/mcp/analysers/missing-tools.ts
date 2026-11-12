import { canonicalJson } from '../../shared/index.js';
import type { AdaptContext } from '../adapt-context.js';
import type { Analyser } from '../analyser.js';
import { MISSING_TOOLS_PROMPT } from '../prompts/missing-tools.js';
import type { Signals } from '../signals.js';
import { toolDefinitions } from './called-tools.js';

export function createMissingToolsAnalyser(): Analyser {
  return {
    name: 'missing-tools',
    category: 'optimisation',
    appliesTo: () => true,
    analyse: () => Promise.resolve([]),
    modelStep: {
      prompt: MISSING_TOOLS_PROMPT,
      targetKind: 'tool',
      input: (ctx, signals) => ({
        unknown_tools: canonicalJson(
          unknownTools(ctx, signals).map((name) => {
            const stats = signals.tools.get(name);
            return { name, calls: stats?.errorsByCode['unknown_tool'] ?? 0, users: stats?.users ?? [] };
          }),
        ),
        tools: toolDefinitions(ctx.tools),
      }),
      targets: (ctx, signals) => new Set(unknownTools(ctx, signals)),
    },
  };
}

const unknownTools = (ctx: AdaptContext, signals: Signals): string[] => {
  const known = new Set(ctx.tools.map((tool) => tool.name));
  return [...signals.tools.keys()].filter((name) => !known.has(name)).sort();
};
