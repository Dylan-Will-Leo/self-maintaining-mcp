# Flag a session ID used as authentication

Branch: `feature/adapt-phase-5--session-id-auth`, from `epic/adapt-phase-5`. Phase 5, ticket 43. Independent.

## What is the problem we are trying to solve?

The MCP spec says servers must not use the `Mcp-Session-Id` as authentication: it identifies a session, it isn't a secret, and anyone who learns it can hijack the session. `transport-exposure` checks binding and origins but not this, and `server.yaml` can't say how an HTTP server authenticates requests after `initialize`.

## Who is impacted?

Users of HTTP MCP servers whose sessions can be hijacked, and maintainers who don't know they are exposed.

## What is the proposed solution?

Decision: a `server.yaml` field, not a source scan. `http.sessionAuth` says whether the server authenticates every request (`per-request`) or trusts the session after `initialize` (`session-id`). `transport-exposure` flags `session-id`.

## Technical approach

- `ServerConfigSchema` (`src/mcp/server-config.ts`): `http.sessionAuth: 'per-request' | 'session-id'`, required on `http` servers. All `config/` fixtures with an `http` block get `per-request`.
- `transport-exposure` (`src/mcp/analysers/transport-exposure.ts`) adds a rule: `sessionAuth: session-id` gives a `critical` finding on `{ kind: 'config', name: 'http.sessionAuth' }`, from `config/adapt.yaml` `transport-exposure.sessionAuthUrgency`, a security value an override may only raise.
- Suggestion: authenticate every request with the API key or OAuth token, and treat the session ID as an identifier only.
- New fixture `config/session-auth/`: `config/exposed-transport` with a safe host and origins and `sessionAuth: session-id`.
- The `access-control` specialist's `skills/transport-exposure.md` covers the new rule.
- Why not a source scan: hosting code varies too much to find reliably, and a false negative on a security rule is worse than asking the maintainer to declare it.

## Definition of done

- [x] Tests written first (TDD)
- [x] `config/session-auth` yields exactly one `critical` `transport-exposure` finding
- [x] `config/healthy`, `config/oauth-healthy` and every other fixture's findings are unchanged
- [x] An `http` `server.yaml` without `sessionAuth` fails validation naming the field
- [x] Typecheck, lint and the relevant tests pass
- [x] MCP analysers table, phase 5 list and `server.yaml` contract updated; `npm run fixtures:reports` rerun
