import { canonicalJson } from '../../shared/index.js';
import type { Analyser } from '../analyser.js';
import { TOOL_NAMING_PROMPT } from '../prompts/tool-naming.js';

export function createToolNamingAnalyser(): Analyser {
  return {
    name: 'tool-naming',
    category: 'optimisation',
    appliesTo: (ctx) => ctx.tools.length > 0,
    analyse: () => Promise.resolve([]),
    modelStep: {
      prompt: TOOL_NAMING_PROMPT,
      targetKind: 'tool',
      input: (ctx) => ({
        tools: canonicalJson(ctx.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))),
      }),
      targets: (ctx) => new Set(ctx.tools.map((tool) => tool.name)),
    },
  };
}
