import { analyserPrompt } from './shared.js';

export const CHAINING_PATTERNS_PROMPT = analyserPrompt({
  analyser: 'chaining-patterns',
  version: 1,
  mode: 'hybrid',
  role: 'You check whether AI agents need several tool calls of one MCP server for a task that one tool could do.',
  task: 'Find recurring tool call chains an agent uses to do one task, including chains with a repeated tool. For each, name and describe one task-shaped tool that replaces the chain.',
  lookFor: [
    'a chain in a large share of sessions where each call feeds the next, such as list then get then refund',
    'chains with a repeated tool, such as get_order called once per item of a list',
  ],
  dontFlag: [
    'chains that are separate tasks done one after another in the same session',
    'a chain seen in only a few sessions',
  ],
  urgency: {
    medium: 'the chain is in a large share of sessions, so one task-shaped tool saves round trips for most agents',
    low: 'any other recurring chain worth a task-shaped tool',
  },
  targets: 'the chain strings in the chains block, written exactly as given',
  data: {
    chains: 'the total session count, and each chain seen in at least 2 sessions with its session count',
    tools: 'the name, description and input schema of each tool in those chains',
  },
});
