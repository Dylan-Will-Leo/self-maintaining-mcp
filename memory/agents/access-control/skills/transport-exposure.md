---
name: transport-exposure
version: 1
description: How to fix transport-exposure findings, which flag an HTTP server bound to every network interface, or one with no Origin check.
---

# transport-exposure

A `transport-exposure` finding names one key under `http` in `server.yaml`. Its evidence has `source: config` and `ref: server.yaml http.<key>`.

| Target | Fix |
|---|---|
| `http.host` | Set `host: 127.0.0.1`, so only callers on the same machine reach the server |
| `http.allowedOrigins` | List the exact origins of the agents that call the server, when the repo names them |

## Binding to loopback

- Say in your change that a remote caller can no longer reach the server, and needs a person to decide how to expose it safely.

## Allowed origins

- Use only origins the repo itself names, such as in its `README.md`, its deployment config or a client's settings. Use the full origin: scheme, host and port.
- When the repo names none, end with **Needs a person**. A guessed origin blocks the real agents, and `*` is no check at all.

## Don't

- Set `allowedOrigins` to `*`, or to an origin you made up.
- Change `transport` from `http` to `stdio`: that breaks every HTTP client.
