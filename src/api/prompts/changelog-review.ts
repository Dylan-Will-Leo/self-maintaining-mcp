import { CHANGELOG_OUTPUT_RULES, specAnalyserPrompt } from './shared.js';

export const CHANGELOG_REVIEW_PROMPT = specAnalyserPrompt(
  {
    analyser: 'changelog-review',
    version: 1,
    mode: 'model-only',
    role: "You read an API's changelog for the maintainers of an MCP server whose tools call the API, and find breaking changes its OpenAPI spec doesn't show.",
    task: 'Read the changelog block. Report each change that can break or change what a tool gets while every request and response keeps its shape: a new or lower rate limit, a changed default, a field whose meaning changed, a new limit on page size or input length. Name the operation it affects, or the server when it affects the whole API.',
    lookFor: [
      'a rate limit, quota or concurrency limit added or lowered, on one operation or the whole API',
      'a default value that changed, such as a page size, sort order or currency',
      'a field that keeps its name and type but now means something else, such as a unit or time zone',
      'a request now rejected that used to work, for a reason the schema can\'t express',
    ],
    dontFlag: [
      'a change the delta block already lists: an added, removed or changed operation',
      'a fix, a typo, a documentation-only change or a new optional feature',
      'an operation the changelog doesn\'t name and doesn\'t clearly affect',
    ],
    urgency: {
      high: 'the change affects an operation in the bound block, or the whole API',
      medium: 'the change affects only operations no tool calls',
    },
    targets: 'the target of an operation in the new spec, as the bound block or the changelog names it, or the server name for a change to the whole API',
    data: {
      changelog: 'the changelog text, written by the API\'s company, as one JSON string',
      delta: 'what the spec itself shows changed: the operations added, removed and changed',
      bound: 'each operation a tool calls: its target, method, path and the tools that call it',
      server: 'the server name, the only target for a change to the whole API',
    },
    evidence: 'quote the changelog line as the changelog evidence, and cite api-bindings.yaml for each tool it affects.',
  },
  CHANGELOG_OUTPUT_RULES,
);
