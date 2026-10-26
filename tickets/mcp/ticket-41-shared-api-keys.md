# Flag API keys shared across clients

Branch: `feature/adapt-phase-4--shared-api-keys`, from `epic/adapt-phase-4`. Phase 4, ticket 41. Lands after ticket 37, which adds the `kind` guard to `api-keys`. Regenerates every log fixture, so land it apart from ticket 40 to avoid fixture conflicts.

## What is the problem we are trying to solve?

One API key copied into several clients, such as Claude Code, Cursor and a CI job, can't be revoked for one of them without breaking the others, and a leak can't be traced to a client. `authenticate` resolves a key to one `userId`, and `UsageEvent` records neither the key nor the client, so a shared key looks like one user.

## Who is impacted?

MCP server maintainers who need to revoke or rotate a key, and the callers who share it.

## What is the proposed solution?

Every usage event records a key ID, a short non-secret hash of the key, and the client name the caller sent in `initialize`. `api-keys` flags a key used from two or more clients in the window and suggests one key per client.

## Technical approach

- `UsageEvent` gains two optional fields, set only on authenticated events:
  - `keyId?: string`: first 12 hex characters of the SHA-256 of the key, so the key can't be recovered.
  - `clientName?: string`: `clientInfo.name` from `initialize`, read with `server.server.getClientVersion()`. Left out when the client sent none.
- `withUsage` (`src/mcp/with-usage.ts`) computes both. `authenticate` keeps its signature.
- `api-keys` (`src/mcp/analysers/api-keys.ts`) gains a rule: a `keyId` seen with at least `minClients` distinct `clientName`s, default `2`. Events without `clientName` don't count.

  | Rule | `target` | Urgency | Evidence detail |
  |---|---|---|---|
  | One key, 2 or more clients | `{ kind: 'grant', name: <userId> }` | `medium` | One line per key, ref the first and last `ts`: `key 3f2a9c1b04de: claude-code, cursor (140 calls)` |

- Suggestion: issue one key per client so each can be revoked and rotated alone.
- Add **Key ID** to the glossary in `plans/OVERVIEW.md`.
- Fixtures:
  - `connectClient` in `test/fixtures.ts` takes a `clientName` option. Scenarios set one per session.
  - Existing scenarios use one client per user, so they stay silent.
  - `logs/shared-key.jsonl`: `support-bot`'s key used from `support-desk` and `ci-runner`. Recorded with `npm run fixtures:logs`.
- `minClients` and the rule's urgency go in `config/adapt.yaml` under `analysers.api-keys`, and in `AdaptSettingsSchema`. `api-keys` is a security analyser, so add `minClients` to the strictness table as `lower` and the urgency key as `more urgent`.

## Definition of done

- [ ] Tests written first (TDD) and passing for new or changed behavior
- [ ] `withUsage` records `keyId` and `clientName` on authenticated events, and neither on `unauthenticated` ones
- [ ] No usage event, fixture or finding contains a raw key
- [ ] `healthy` + `config/healthy` + `logs/shared-key` gives one `api-keys` finding on grant `support-bot`, `medium`
- [ ] `logs/healthy` gives no shared-key finding, and every other e2e row is unchanged after regeneration
- [ ] One client, a client with no name, and a custom `minClients` are covered (`it.each`)
- [ ] Typecheck, lint and tests pass
- [ ] `plans/MCP/OVERVIEW.md`: `UsageEvent` type, `withUsage` contract, `api-keys` row and the fixtures list updated. Glossary has Key ID

## Out of scope

- OAuth: a token changes on every refresh, so its key ID means nothing across the window, and `api-keys` doesn't apply.
- Client IP or user agent: the stdio transport has neither, and both are personal data.
