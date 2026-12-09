---
name: transport-exposure
version: 3
description: How to fix transport-exposure findings, which flag an HTTP server bound to every network interface, one with no Origin check, or one that trusts the session ID as authentication.
---

# transport-exposure

A `transport-exposure` finding names one key under `http` in `server.yaml`. Its evidence has `source: config` and `ref: server.yaml http.<key>`.

| Target | Fix |
|---|---|
| `http.host` | Set `host: 127.0.0.1`, so only callers on the same machine reach the server |
| `http.allowedOrigins` | List the exact origins of the agents that call the server, when the repo names them |
| `http.sessionAuth` | Authenticate every request with the API key or OAuth token, then set `sessionAuth: per-request` |

## Binding to loopback

- Say in your change that a remote caller can no longer reach the server, and needs a person to decide how to expose it safely.

## Allowed origins

- Use only origins the repo itself names, such as in its `README.md`, its deployment config or a client's settings. Use the full origin: scheme, host and port.
- When the repo names none, end with **Needs a person**. A guessed origin blocks the real agents, and `*` is no check at all.

## Session auth

- `sessionAuth: session-id` means the server checks credentials at `initialize` and then trusts the `Mcp-Session-Id`. Anyone who learns the ID can use the session.
- Fix the code first: the request handler checks the API key or OAuth token on every request, not only on `initialize`. The tester's test sends a request with a valid session ID and no credentials, and expects it refused.
- Change `server.yaml` to `per-request` only in the same change as the code. Changing the field alone hides the finding without fixing it.
- MCP spec 2026-07-28 removes protocol sessions and `Mcp-Session-Id`. The check applies to servers on 2025-11-25 or earlier, which is every server the SDK lists today. Don't remove session handling to fix it: that breaks 2025-11-25 clients. Authenticate every request instead.
- The same rule holds for a 2026-07-28 server's state handles, such as a cart or workflow ID passed as a tool argument: the server checks the caller's credentials on every call, never the handle alone.

## Don't

- Set `allowedOrigins` to `*`, or to an origin you made up.
- Change `transport` from `http` to `stdio`: that breaks every HTTP client.
