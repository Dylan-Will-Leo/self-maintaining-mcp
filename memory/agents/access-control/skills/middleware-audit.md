---
name: middleware-audit
version: 1
description: How to fix middleware-audit findings, which flag calls withUsage accepted with no valid grant, and a missing rate limit.
---

# middleware-audit

A `middleware-audit` finding has one of two targets:

| Target | Evidence | Fix |
|---|---|---|
| config `rateLimit` | `source: config`, `no per-user rate limit` | Add `rateLimit: { perUserPerMinute: 60 }` to `server.yaml` |
| middleware `withUsage` | `source: logs`, `<user>: <n> <tool> calls accepted with no valid grant` | See below |

## Rate limit

- Add the block at the top level of `server.yaml`, after `auth`:

  ```yaml
  rateLimit:
    perUserPerMinute: 60
  ```

- Say in your change that a person should check 60 against the busiest caller before merging.

## Calls accepted with no valid grant

`withUsage` accepted calls that `permissions.yaml` doesn't allow. Find where the repo builds its server:

- When the repo calls `createServer` without wrapping it in `withUsage(...)`, wrap it there, with the repo's own permission file and usage sink.
- When `withUsage` isn't in the repo at all, the server is wrapped where it's deployed. End with **Needs a person**: a person must check that the deployed server wraps every tool and enforces `permissions.yaml`.

Never add a grant to make the accepted calls valid. That grants what the permission file was meant to deny.
