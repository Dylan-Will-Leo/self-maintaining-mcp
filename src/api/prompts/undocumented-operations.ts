import { specAnalyserPrompt } from './shared.js';

export const UNDOCUMENTED_OPERATIONS_PROMPT = specAnalyserPrompt({
  analyser: 'undocumented-operations',
  version: 1,
  mode: 'confirm',
  role: "You judge endpoints an API serves but its OpenAPI spec doesn't document, seen in the API's gateway logs, for the maintainers of an MCP server whose tools call the API.",
  task: 'For each path in the undocumented block, say from its method, path, call counts and statuses, and from the documented operations next to it, what it most likely does. Then say whether a current tool should cover it once the spec documents it, or a new tool, by name.',
  lookFor: [
    'a path under a documented operation, such as a sub-resource of one order, that a tool calling that operation could cover',
    'a path that does a task no current tool does, which deserves a new tool once documented',
    'a path that writes or deletes, which a tool should only call once its behaviour is documented',
  ],
  dontFlag: [
    'a path the undocumented block does not list',
    "a path whose purpose you can't tell from its method, path and neighbours",
    'any suggestion to call an undocumented endpoint from a tool before the spec documents it',
  ],
  urgency: {
    low: 'always, since an undocumented endpoint is coverage, never a break',
  },
  targets: 'the target of each path in the undocumented block, exactly as written there',
  data: {
    undocumented: 'each method and path the rule check found in gateway traffic with no matching operation: its target, method, path, call count and calls per status',
    neighbours: 'the documented operations whose path starts with the same segment: their target, method, path, summary, parameters and response fields',
    tools: 'each current tool: its name, description and the operations it calls',
  },
  evidence: 'cite the spec pointer of the documented neighbour you reason from, and api-bindings.yaml for an existing tool you name.',
});
