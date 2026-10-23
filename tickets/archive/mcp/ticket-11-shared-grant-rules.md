# Share the grant rules between `withUsage` and the analysers

Branch: `feature/adapt-phase-2--shared-grant-rules`, from `epic/adapt-phase-2`. Phase 2, ticket 11 of 21: lands before [`middleware-audit`](../../mcp/ticket-17-middleware-audit-analyser.md) and [`api-keys`](../../mcp/ticket-18-api-keys-analyser.md).

## What is the problem we are trying to solve?

Two rules about grants exist twice, once in the usage middleware and once in the analysers:

| Rule | Usage middleware | Analysers |
|---|---|---|
| Does a grant cover a tool? | inline in `isGranted`, `src/mcp/with-usage.ts` | `grantCovers`, `src/mcp/analysers/scopes.ts` |
| Is a grant expired? | valid while `expires > now` | `expired-permissions` expires when `expires < now` |

The copies can drift. A new scope form added to one but not the other makes `dangerous-permissions` and `unused-permissions` describe access the middleware doesn't actually grant. The expiry rule already differs: at the exact `expires` instant the middleware treats a grant as expired and `expired-permissions` doesn't.

## Who is impacted?

MCP server maintainers reading the adapt report, and the pipeline acting on it. A finding that disagrees with what the middleware enforces is a misreport the company filter can't detect.

## What is the proposed solution?

One copy of each rule, used by the usage middleware and by the analysers that describe what the middleware allows. Analysers that check whether the middleware was bypassed keep their own logic.

## Technical approach

- Move `WILDCARD_SCOPE`, `toolScope`, `scopedTool` and `grantCovers` from `src/mcp/analysers/scopes.ts` to `src/mcp/permission-file.ts`, next to `Grant`. The middleware must not import from `src/mcp/analysers/`. Delete `scopes.ts`.
- Add `isGrantExpired(grant: Grant, now: Date): boolean` to `permission-file.ts`. A grant is expired when `expires <= now`, the middleware's current meaning.
- `isGranted` in `with-usage.ts` uses `grantCovers` and `isGrantExpired`. No behavior change.
- `expired-permissions` uses `isGrantExpired`. A grant expiring exactly at the clock becomes expired: update `analyse_timestampsEqualToExpiry_areNotExpiredOrAfterExpiry` to match.
- `dangerous-permissions` and `unused-permissions` import from `permission-file.ts`.
- **Checks for a middleware bypass don't use the shared rules.** If the auditor shares the middleware's rule, a bug in that rule hides itself. `expired-permissions` already counts accepted calls without scope matching. Write this rule into the `middleware-audit` row of `plans/MCP/OVERVIEW.md`, so phase 2 builds it independently.

## Definition of done

- [x] Tests written first (TDD) and passing for `grantCovers` and `isGrantExpired`, including the exact expiry instant
- [x] Existing `with-usage` tests pass unchanged
- [x] `config/healthy` + `logs/healthy` still gives no findings from any phase 1 analyser
- [x] `src/mcp/analysers/scopes.ts` deleted, no grant rule defined outside `permission-file.ts`
- [x] Typecheck, lint and tests pass
- [x] `middleware-audit` plan row says bypass checks use their own logic

## Out of scope

- New scope forms such as `tools:read:*`: no need yet. This ticket makes adding one a single change.
- `middleware-audit` itself: a phase 2 analyser with its own ticket.
