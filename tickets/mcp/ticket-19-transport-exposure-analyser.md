# `transport-exposure` analyser

Branch: `feature/adapt-phase-2--transport-exposure-analyser`, from `epic/adapt-phase-2`. Phase 2, ticket 19 of 21. No dependencies.

## What is the problem we are trying to solve?

An HTTP MCP server bound to `0.0.0.0` is reachable from every network the host is on. Without an `Origin` allow-list, a web page the user visits can reach a local server through DNS rebinding. The MCP transport spec asks servers to bind to localhost and validate `Origin`. The server config can break both rules silently.

## Who is impacted?

Anyone running the server on a laptop or shared host, and the data its tools expose.

## What is the proposed solution?

Flag HTTP transport settings in `server.yaml` that expose the server beyond the caller it's meant for.

## Technical approach

- `src/mcp/analysers/transport-exposure.ts` exports `createTransportExposureAnalyser()`. Category `security`. `appliesTo`: `ctx.config.transport === 'http'`.
- One finding per setting:

  | Rule | `target` | Evidence detail |
  |---|---|---|
  | `http.host` is `0.0.0.0` or `::` | `{ kind: 'config', name: 'http.host' }` | `bound to 0.0.0.0, all interfaces` |
  | `http.allowedOrigins` empty or containing `*` | `{ kind: 'config', name: 'http.allowedOrigins' }` | `no Origin check` |

- Urgency `high`, confidence `1`, evidence source `config`, ref `server.yaml http.<field>`.
- Suggestions: bind to `127.0.0.1` unless remote callers need the server; list the exact origins of the agents that call it.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `config/exposed-transport` gives exactly two findings, on `http.host` and `http.allowedOrigins`
- [ ] `config/healthy` gives no findings
- [ ] A stdio config is skipped with reason `does not apply`
- [ ] `::` and `*` are covered (`it.each`)
- [ ] Typecheck, lint and tests pass
- [ ] `transport-exposure` row in `plans/MCP/OVERVIEW.md` matches the rules built

## Out of scope

- Session ID used as authentication: `server.yaml` doesn't describe it, and there's no HTTP entry point in source to check yet.
