import { analyserPrompt } from './shared.js';

export const MISSING_TOOLS_PROMPT = analyserPrompt({
  analyser: 'missing-tools',
  version: 1,
  mode: 'model-only',
  role: 'You check which tasks AI agents try to do on one MCP server that it has no tool for.',
  task: 'Agents called the tools in the unknown_tools block, but the server has no such tools. For each one that matters, suggest the tool to add, with a one-line description, or name the existing tool in the tools block that agents meant.',
  lookFor: [
    'unknown tools called often or by several users: a task agents need',
    'unknown tools that are a misspelling or a synonym of an existing tool',
  ],
  dontFlag: [
    'a single call from one user that looks like a typo agents already corrected',
    'unknown tools that an existing tool already covers under its own name, unless agents keep missing it',
  ],
  urgency: {
    high: 'the unknown tool is called by most users, so a common task fails',
    medium: 'the unknown tool is called repeatedly or by several users',
    low: 'any other unknown tool worth adding or pointing agents away from',
  },
  targets: 'the names in the unknown_tools block',
  data: {
    unknown_tools: 'each tool name agents called that the server lacks, with its call count and users',
    tools: 'every tool the server has, with its name, description and input schema',
  },
});
