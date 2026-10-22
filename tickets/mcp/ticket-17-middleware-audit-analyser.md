# `middleware-audit` analyser

Branch: `feature/adapt-phase-2--middleware-audit-analyser`, from `epic/adapt-phase-2`. Phase 2, ticket 17 of 21. Depends on [shared grant rules](../archive/mcp/ticket-11-shared-grant-rules.md).

## What is the problem we are trying to solve?

`withUsage` is the only thing between a caller and the tools. If a tool is reachable without it, or it isn't configured to limit callers, the permission file says one thing and the server does another. Nothing reports that today. `expired-permissions` catches one case, calls accepted on an expired grant, but not calls accepted with no grant at all.

## Who is impacted?

MCP server maintainers, and the companies whose data the tools expose.

## Why it's important or urgent?

A call accepted without a valid grant is an auth bypass, the plan's top urgency.

## What is the proposed solution?

One analyser that audits the middleware from the outside: it compares what the logs show was accepted with what the permission file allows, and checks the server config sets a rate limit.

## Technical approach

- `src/mcp/analysers/middleware-audit.ts` exports `createMiddlewareAuditAnalyser()`. Category `security`.
- **Accepted without a grant.** An `ok` event whose user had no unexpired grant naming the tool (`tools:<tool>` or `tools:*`) at the event's `ts`, including every `anonymous` `ok` event.
  - **Written independently of `permission-file.ts`**, as [shared grant rules](../archive/mcp/ticket-11-shared-grant-rules.md) requires: if the audit shared the middleware's rule, a bug in that rule would hide itself. Add a test that pins both to the same answers on the fixtures.
  - One finding, target `{ kind: 'middleware', name: 'withUsage' }`, urgency `critical`, confidence `1`. One evidence line per user and tool: `logs`, ref `<first ts>..<last ts>`, `alice: 130 get_order calls accepted with no valid grant`.
  - Suggestion: check that `withUsage` wraps the server and that the permission file in use is this one.
- **No rate limit.** `ctx.config.rateLimit` missing. Target `{ kind: 'config', name: 'rateLimit' }`, urgency `high`, confidence `1`, evidence `config`, ref `server.yaml rateLimit`. Suggestion: set `rateLimit.perUserPerMinute`.
- **Move the bypass check out of `expired-permissions`.** It keeps only "grant past `expires` still in the file", always `medium`. That leaves one owner for accepted calls, and fixes a false `critical`: today, a user with one expired grant and one current grant has their valid calls counted as accepted after expiry. Update its tests and the plan row.
- New fixture `config/no-rate-limit`: `healthy` without `rateLimit`. Add it to `fixtures/README.md` and to the `diffFromHealthy` test.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `config/expired-grant` with `logs/healthy` gives one `critical` finding on `withUsage`, with evidence for `alice`
- [ ] `config/no-rate-limit` gives one `high` finding on `rateLimit`
- [ ] `config/healthy` with `logs/healthy` gives no findings
- [ ] Denied and error events are never counted as accepted
- [ ] A test pins the audit's grant check and `permission-file.ts` to the same answers on every config fixture
- [ ] `expired-permissions` no longer reports accepted calls, and a user with an expired and a current grant gives only the `medium` finding
- [ ] `config/no-rate-limit` added, listed in `fixtures/README.md` and covered by the `diffFromHealthy` test
- [ ] Typecheck, lint and tests pass
- [ ] `middleware-audit` and `expired-permissions` rows in `plans/MCP/OVERVIEW.md` updated

## Out of scope

- Tools registered outside `withUsage` in source: the fixture servers are wrapped by the host, not in `server.ts`, so there's no source to check yet. Revisit when a hosting entry point exists.
- Usage events missing `userId`, and secrets or personal data in logs: `UsageEventSchema` requires `userId` and stores arguments only as `argsHash`, so a valid log can't show either.
