---
name: overused-tools
version: 1
description: How to fix overused-tools findings, which flag tools that take most of the calls or are called again with the same arguments in a session.
---

# overused-tools

An `overused-tools` finding names one tool. Each evidence item is one problem, with `source: logs` and the tool name as its `ref`:

| Evidence detail | Problem | Fix |
|---|---|---|
| `<n> of <calls> calls repeat arguments already sent in the same session` | Repeated | Cache the tool's results per session |
| `<share> of <calls> calls` | Dominant | Batch lookups, or page a list tool so one call answers more |

A model finding can suggest a different fix, such as returning more fields from a list tool. That changes what a tool returns, so hand it off to `tool-design` instead.

## Caching per session

- Cache only when the tool has `readOnlyHint: true`. Without it, end with **Needs a person**.
- Key the cache by the session id from the handler's `extra.sessionId`, and by every argument the handler reads. A server with no session id uses one key for its one connection.
- Cache only successful results. An error is answered again, since the cause can change.
- Every tool that writes what the cached tool reads drops the cache entries for what it changed, such as `create_refund` and `delete_order` dropping one order's entries. Read each write tool's handler to find them.
- A cache hit returns the same result the handler gave, and skips the handler's work.
- Keep the cache in the server instance, not in a module-level variable, so two servers never share it.

## Batching

- Add an optional array argument, such as `orderIds`, beside the existing one, and keep single calls working.
- Return the batch as the same items the single call returns, in the order asked.

## Don't

- Cache across sessions unless the finding shows repeats across them.
- Cache a tool whose answer depends on the caller and key it without the caller.
