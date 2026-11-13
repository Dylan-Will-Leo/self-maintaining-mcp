---
name: tool-performance
version: 1
description: How to fix tool-performance findings, which flag tools whose p95 latency is too high or whose calls time out or fail.
---

# tool-performance

A `tool-performance` finding names one tool. Each evidence item is one problem, with `source: logs` and the tool name as its `ref`:

| Evidence detail | Problem | Fix, in order of preference |
|---|---|---|
| `p95 <n> ms over <calls> calls` | Slow | Page the result, or lower the page size limit. Cache it only when the tool is read-only and calls repeat |
| `<n> of <calls> calls timed out` | Timing out | Bound the work one call does: a page size limit, or an early tool error past a deadline |
| `<n> of <calls> calls failed: ... protocol_error` | Throwing | Not a performance change. End with **Needs a person** unless the cause is plain from the handler |

## Paging a tool

- When the tool already pages, lower its page size limit to one the handler answers well within the timeout. Keep the default page size and the cursor format.
- When it doesn't page, add an optional `limit` and `cursor` with the server's existing paging pattern. Calls with neither return the first page.
- Describe the new limit in the parameter's description: `Page size, 1 to 20. Defaults to 2`.
- A lower limit rejects calls that asked for more. Say so in one line of the change, so the reviewer and the PR description name it.

## Failing fast

- Return a tool error with `isError: true` and a message that says what to do instead, such as asking for a smaller page.
- Never raise the server timeout as the only fix.

## Don't

- Change the fields a tool returns, or drop results from a page: agents page through with `nextCursor`.
- Add caching to a tool without `readOnlyHint: true`.
