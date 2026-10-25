import { analyserPrompt } from './shared.js';

export const OVERUSED_TOOLS_PROMPT = analyserPrompt({
  analyser: 'overused-tools',
  version: 1,
  mode: 'hybrid',
  role: 'You check whether AI agents call the tools of one MCP server more often than their tasks need.',
  task: 'Find tools agents call more than the task needs, from each tool share of calls and how often it repeats arguments already sent in the same session. Say what to cache, batch or paginate, and how, for each tool.',
  lookFor: [
    'a tool repeated with the same arguments in a session: its result could be cached or returned once',
    'a tool called once per item where one call for many items would do: suggest batching',
    'a list tool called many times to walk pages: suggest a larger page or a filter',
  ],
  dontFlag: [
    'a tool with a high share of calls that are all different and needed, such as the main read tool of the server',
  ],
  urgency: {
    medium: 'most calls to the tool repeat or could be batched',
    low: 'some calls could be saved',
  },
  targets: 'the tool names in the usage block',
  data: {
    tools: 'the name, description and input schema of each tool called in the window',
    usage: 'the total call count, and per tool its calls, share of all calls, repeated calls and repeat rate',
  },
});
