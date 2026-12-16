import { specAnalyserPrompt } from './shared.js';

export const RENAMED_OPERATIONS_PROMPT = specAnalyserPrompt({
  analyser: 'renamed-operations',
  version: 1,
  mode: 'confirm',
  role: 'You check whether an API operation that changed between two versions of an OpenAPI spec is the same operation under a new name, method or path, for the maintainers of an MCP server whose tools call the API.',
  task: "For each pairing in the pairings block, decide from both operations' summaries, parameters and response fields whether a new operation is the old one renamed or moved. For each pairing you confirm, say which tools to repoint and what else changed that a repointed tool would notice.",
  lookFor: [
    'the same purpose in the summary, in other words',
    'the same parameters and response fields, with at most a few added, removed or renamed',
    'a parameter or response field the new operation dropped, which a repointed tool would still send or read',
  ],
  dontFlag: [
    'a pairing whose operations do different things, even with the same method and path shape',
    'an operation the pairings block does not list',
    'a pairing with several candidates when you can\'t tell which one is the old operation',
  ],
  urgency: {
    critical: 'the pairing lists tools that call the old operation',
    medium: 'the pairing lists no tools',
  },
  targets: 'the target of each pairing in the pairings block',
  data: {
    pairings: 'each pairing the rule check found: its target, the tools that call the old operation, the old operation (was) and its candidate new operations (now)',
  },
  evidence: 'cite the spec pointer of the old or the new operation, and api-bindings.yaml for each tool that calls the old one.',
});
