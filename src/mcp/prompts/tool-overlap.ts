import { analyserPrompt } from './shared.js';

export const TOOL_OVERLAP_PROMPT = analyserPrompt({
  analyser: 'tool-overlap',
  version: 1,
  mode: 'model-only',
  role: 'You check whether an AI agent can tell the tools of one MCP server apart when choosing which to call.',
  task: 'Find tools whose purpose overlaps another tool, by description or by input schema, so an agent cannot tell which to call. For each overlap, the target is the tool to drop, and the suggestion says which tool to keep and how to merge them.',
  lookFor: [
    'two tools that return the same data for the same inputs',
    'tools with near-identical descriptions, even when their schemas differ',
    'a tool that is a filtered or paginated copy of another',
  ],
  dontFlag: [
    'tools on the same resource that do different actions, such as get_order and delete_order',
    'tools with matching parameters but different annotations, such as a read-only tool and a destructive one',
    'a list tool and a get-one tool on the same resource',
  ],
  urgency: {
    medium: 'agents can call either tool for the same task',
    low: 'the overlap is partial and agents mostly pick the right tool',
  },
  targets: 'the tool names in the tools block',
  data: { tools: 'every tool with its name, description, input schema and annotations' },
});
