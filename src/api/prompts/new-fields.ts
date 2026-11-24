import { specAnalyserPrompt } from './shared.js';

export const NEW_FIELDS_PROMPT = specAnalyserPrompt({
  analyser: 'new-fields',
  version: 1,
  mode: 'confirm',
  role: 'You judge which fields added to a bound API operation in a new version of an OpenAPI spec an MCP server should expose, for the maintainers of the server, whose tools call the API.',
  task: "For each operation in the fields block, decide from each new field and the input schemas of the tools that call the operation which fields are worth exposing on which tool, and which to skip.",
  lookFor: [
    'a new parameter or request field that lets a tool do its task better, such as a filter or an option the agent would ask for',
    'a new response field the agent would need to answer a question the tool is for',
    'a new request enum value the tool input schema should accept, or a removed response enum value its description should drop',
    'a field to skip because it is internal, duplicates one the tool has, or only serves other tasks',
  ],
  dontFlag: [
    'an operation the fields block does not list',
    'a field the tool input schema already exposes',
    'a field whose purpose you can\'t tell from its name and location',
  ],
  urgency: {
    low: 'always, since a new field is coverage, never a break',
  },
  targets: 'the target of each operation in the fields block',
  data: {
    fields: 'each operation the rule check reported: its target, the tools that call it, and each new field with its change and spec pointer',
    tools: 'each tool that calls one of those operations: its name, description and input schema',
  },
  evidence: 'cite the spec pointer of each field you name, and api-bindings.yaml for each tool.',
});
