# `api-keys` analyser

Branch: `feature/adapt-phase-2--api-keys-analyser`, from `epic/adapt-phase-2`. Phase 2, ticket 18 of 21. Lands after [shared grant rules](ticket-11-shared-grant-rules.md).

## What is the problem we are trying to solve?

An API key in a URL ends up in proxy logs, browser history and referrer headers. A key that never expires stays valid long after it leaks. The server config allows both, and nothing warns about it.

## Who is impacted?

MCP server maintainers and every caller whose key can leak.

## What is the proposed solution?

Flag API key settings in `server.yaml` that make keys easy to leak or keep valid too long.

## Technical approach

- `src/mcp/analysers/api-keys.ts` exports `createApiKeysAnalyser(thresholds?)`. Category `security`. `appliesTo` is always true while `ServerConfigSchema` accepts only `api-key` auth. When `oauth` joins, reading `auth.keysInQuery` stops typechecking until a `kind` guard is added.
- One finding per setting, so each can be fixed and tracked on its own:

  | Rule | `target` | Urgency | Evidence detail |
  |---|---|---|---|
  | `keysInQuery: true` | `{ kind: 'config', name: 'auth.keysInQuery' }` | `high` | `keys accepted in the query string` |
  | No `maxKeyAgeDays` | `{ kind: 'config', name: 'auth.maxKeyAgeDays' }` | `medium` | `keys never expire` |
  | `maxKeyAgeDays` over `maxKeyAgeDays` threshold, default `365` | `{ kind: 'config', name: 'auth.maxKeyAgeDays' }` | `medium` | `keys valid for 730 days (threshold 365)` |

- Evidence source `config`, ref `server.yaml auth.<field>`. Confidence `1`.
- Suggestions: accept keys only in the `Authorization` header; set `maxKeyAgeDays` to 90 or less and rotate keys.

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] `config/weak-api-keys` gives exactly two findings: `auth.keysInQuery` `high` and `auth.maxKeyAgeDays` `medium`
- [x] `config/healthy` gives no findings
- [x] Key age over and under the threshold, and a custom threshold, are covered (`it.each`)
- [x] Typecheck, lint and tests pass
- [x] `api-keys` row in `plans/MCP/OVERVIEW.md` matches the rules built

## Out of scope

- One key shared by several users: neither `server.yaml` nor `UsageEvent` holds keys, so it can't be seen. It needs a key ID on `UsageEvent`, a separate ticket.
