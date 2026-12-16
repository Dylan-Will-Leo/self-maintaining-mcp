import { specAnalyserPrompt } from './shared.js';

export const NEW_OPERATIONS_PROMPT = specAnalyserPrompt({
  analyser: 'new-operations',
  version: 1,
  mode: 'confirm',
  role: 'You judge how an MCP server should cover API operations added in a new version of an OpenAPI spec, for the maintainers of the server, whose tools call the API.',
  task: "For each operation in the added block, decide from its summary, parameters and response fields, and from the current tools' names, descriptions and operations, whether it deserves a new task-shaped tool or extends an existing tool. Name the new tool or the existing one.",
  lookFor: [
    'an operation that does a task no current tool does, which deserves a new tool named for that task',
    'an operation that adds an option or a step to what a current tool already does, which that tool should call',
    'an operation that writes, deletes or can\'t be undone, which a new tool should say in its description',
  ],
  dontFlag: [
    'an operation the added block does not list',
    'an operation whose purpose you can\'t tell from its summary, parameters and response fields',
    'a tool name that copies the operation path instead of naming the task',
  ],
  urgency: {
    low: 'always, since a new operation is coverage, never a break',
  },
  targets: 'the target of each operation in the added block',
  data: {
    added: 'each operation the rule check found added: its target, method, path, summary, parameters and response fields',
    tools: "each current tool: its name, description and the operations it calls",
  },
  evidence: 'cite the spec pointer of the added operation, and api-bindings.yaml for an existing tool you name.',
});
