# `breaking-responses` analyser

Branch: `feature/api-phase-1--breaking-responses`, from `epic/api-phase-1`. Phase 1, ticket 19 of 24. Depends on [`runSpecAgent`](ticket-15-run-spec-agent.md).

## What is the problem we are trying to solve?

When an operation returns less than before, or returns an enum value the MCP server doesn't know, the tool's output schema fails or it passes agents data that's missing a field. Nothing reports it.

## Who is impacted?

AI agents reading tool output, and MCP servers that mirror response enums, such as `ORDER_STATUSES` in `mcp/healthy`.

## What is the proposed solution?

Report each matched operation whose responses narrowed or gained an enum value, with one evidence entry per change.

## Technical approach

- `src/api/analysers/breaking-responses.ts`, category `compatibility`, rules only. It reads `responses` on each `delta.matched` entry.
- Breaking changes:
  - a field `removed`;
  - `type-changed`;
  - a status `removed`;
  - `enum-added`, the exception the plan explains.
- One finding per operation:
  - Urgency `critical` when bound, `medium` when not. Confidence `1`.
  - Evidence: one `spec` entry per breaking change, then one `config` entry per bound tool.
  - The suggestion names what the tool must stop reading or start accepting.
- `optional` (a response field no longer guaranteed) isn't in the plan's list and isn't reported. Raised as an open question in the plan.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `v2-removed-response-field` and `v2-changed-type` each give `critical` findings on `getOrder` and `listOrders`, with `getOrder` naming `create_refund` and `get_order`
- [ ] `v2-enum-changes` gives `critical` findings on `getOrder` and `listOrders` for `cancelled` only
- [ ] `api/v1` against itself, and `v2-new-field`, give no finding
- [ ] Typecheck, lint and tests pass
