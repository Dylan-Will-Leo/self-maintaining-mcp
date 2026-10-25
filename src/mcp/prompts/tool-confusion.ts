import { analyserPrompt } from './shared.js';

export const TOOL_CONFUSION_PROMPT = analyserPrompt({
  analyser: 'tool-confusion',
  version: 1,
  mode: 'hybrid',
  role: 'You check whether AI agents call the tools of one MCP server wrongly because a name, description or schema misleads them.',
  task: 'Find tools agents get wrong, from each tool tool_error count, sessions that retry with changed arguments, and the tools agents switch to after an error. Read the tool schema and say which parameter or description misleads agents, and how to fix it.',
  lookFor: [
    'a parameter whose name or description does not say its format, so agents send the wrong shape',
    'a description that does not say when to use this tool instead of the one agents switch to',
    'required parameters agents leave out',
  ],
  dontFlag: [
    'errors from business checks the tool is right to make, such as a refund over the order total',
    'tools with only a few errors across many sessions',
  ],
  urgency: {
    high: 'most calls to the tool fail',
    medium: 'a noticeable share of sessions fail on the tool and then retry or switch',
    low: 'agents sometimes get the tool wrong',
  },
  targets: 'the tool names in the usage block',
  data: {
    tools: 'the name, description and input schema of each tool called in the window',
    usage: 'per tool its calls, tool_error count, sessions, sessions that failed, sessions that retried, and the tools agents switched to',
  },
});
