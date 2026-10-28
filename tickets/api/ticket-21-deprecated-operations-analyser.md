# `deprecated-operations` analyser

Branch: `feature/api-phase-1--deprecated-operations`, from `epic/api-phase-1`. Phase 1, ticket 21 of 24. Depends on [`runSpecAgent`](ticket-15-run-spec-agent.md).

## What is the problem we are trying to solve?

A deprecated operation still works, until its sunset date. If the MCP server only finds out when it's removed, tools fail with no warning. Nothing reports a deprecation or how long is left.

## Who is impacted?

MCP server maintainers, who need lead time to move tools to a replacement.

## What is the proposed solution?

Report each operation newly marked `deprecated`, with its sunset date, and raise the urgency as the sunset nears.

## Technical approach

- `src/api/analysers/deprecated-operations.ts`, category `compatibility`, rules only. One finding per `delta.matched` entry with `deprecated: true`.
- The sunset date is the operation's `x-sunset`, an ISO 8601 date. A missing or unparseable `x-sunset` means no sunset date, and the evidence says so.
- Urgency:
  - `high` when bound and the sunset is within `sunsetWithinDays` of `deps.clock()` (default `30`, passed to `createDeprecatedOperationsAnalyser`);
  - `medium` when bound and the sunset is later or absent;
  - `low` when unbound.
  - Confidence `1`.
- A sunset already past is `high`, and the title says so.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `v2-deprecated-endpoint`, with the clock at `2026-10-26`, gives one `high` finding on `listOrders` naming `list_orders` and `2026-11-15`
- [ ] The same fixture with the clock at `2026-10-01` gives `medium`
- [ ] `api/v1` against itself, and every other `v2-*` fixture, give no finding
- [ ] Typecheck, lint and tests pass
