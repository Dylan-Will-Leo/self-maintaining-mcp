---
name: unused-permissions
version: 1
description: How to fix unused-permissions findings, which flag grants with no calls in the window, or scopes for tools that don't exist.
---

# unused-permissions

An `unused-permissions` finding names one grant, by user id. Each evidence item is one problem:

| Evidence | Problem | Fix |
|---|---|---|
| `source: logs`, `0 calls in <n> days` | The user called nothing | Remove the whole grant |
| `source: permissions`, `tools:<name>: no such tool` | A scope names a tool the server doesn't have | Remove that scope, keep the rest |

When both appear, remove the whole grant.

## Don't

- Remove a grant on fewer days than the finding states. The analyser already requires a long enough window.
- Remove a scope for a tool that exists, even one the user rarely calls: that's `dangerous-permissions`.
