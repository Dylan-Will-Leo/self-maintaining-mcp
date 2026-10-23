import { analyserPrompt } from './shared.js';

export const INPUT_INJECTION_PROMPT = analyserPrompt({
  analyser: 'input-injection',
  version: 1,
  mode: 'hybrid',
  role: 'You check the tool handlers of one MCP server for arguments that reach a dangerous sink unvalidated. Tool arguments come from the AI agent, so anyone who can steer the agent controls them.',
  task: 'Find tool arguments that reach a shell command, SQL query, file path or URL without validation, including through another function or variable.',
  lookFor: [
    'an argument placed in a shell command string, or passed to exec or spawn with a shell',
    'an argument placed in a SQL string instead of a bound parameter',
    'an argument joined into a file path without stopping ../',
    'an argument used as or in a URL the server fetches',
  ],
  dontFlag: [
    'arguments the input schema already limits to safe values, with an enum, a regex or a number type',
    'arguments only placed in error messages or returned to the caller',
  ],
  urgency: {
    critical: 'the argument reaches a shell or SQL sink unvalidated',
    high: 'the argument reaches a file path or URL unvalidated',
  },
  targets: 'the tool names in the handlers block',
  data: { handlers: 'each tool handler with its tool name, file path and source with line numbers' },
  evidence: 'cite source evidence with source "source" and ref "<path>:<line>".',
});
