import { canonicalJson } from '../../shared/index.js';
import type { Analyser } from '../analyser.js';
import { TOOL_OVERLAP_PROMPT } from '../prompts/tool-overlap.js';

export function createToolOverlapAnalyser(): Analyser {
  return {
    name: 'tool-overlap',
    category: 'optimisation',
    appliesTo: (ctx) => ctx.tools.length > 1,
    analyse: () => Promise.resolve([]),
    modelStep: {
      prompt: TOOL_OVERLAP_PROMPT,
      targetKind: 'tool',
      input: (ctx) => ({
        tools: canonicalJson(ctx.tools.map(({ name, description, inputSchema, annotations }) => ({ name, description, inputSchema, annotations }))),
      }),
      targets: (ctx) => new Set(ctx.tools.map((tool) => tool.name)),
    },
  };
}
