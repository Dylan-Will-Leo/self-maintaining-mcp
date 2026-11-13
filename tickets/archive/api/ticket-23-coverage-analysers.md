# `new-operations` and `new-fields` analysers

Branch: `feature/api-phase-1--coverage-analysers`, from `epic/api-phase-1`. Phase 1, ticket 23 of 24. Depends on [`runSpecAgent`](ticket-15-run-spec-agent.md).

## What is the problem we are trying to solve?

The API grows: new operations, new optional parameters, new response fields. The MCP server only exposes what it was written against, so agents can't use the new capabilities, and a tool keeps advertising a response enum value the API dropped. Nothing reports what the server could gain.

## Who is impacted?

AI agents that could do more with the API, and MCP server maintainers planning what to add.

## What is the proposed solution?

Two rules-only coverage analysers. One lists new operations, the other lists new fields on bound operations. Both are low urgency. The phase 2 model steps suggest a tool for each.

## Technical approach

- `src/api/analysers/new-operations.ts`, category `coverage`. One finding per `delta.added` entry:
  - Urgency `low`, confidence `1`.
  - Evidence: its `summary` and method and path.
  - Suggestion: consider a tool for it.
- `src/api/analysers/new-fields.ts`, category `coverage`. One finding per bound `delta.matched` entry with any widening change:
  - An optional parameter or request field `added`.
  - A response field `added`.
  - A request `enum-added`.
  - A response `enum-removed`, where the suggestion says to drop the value from the tool's enum and description.
  - Urgency `low`, confidence `1`. Unbound operations are skipped: no tool to extend.
- The two ship together because each is a few lines over the delta. They're one commit.

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] `v2-added-endpoint` gives one `new-operations` finding on `cancelOrder`
- [x] `v2-new-field` gives one `new-fields` finding on `listOrders` naming `currency`
- [x] `v2-enum-changes` gives `new-fields` findings on `getOrder` and `listOrders` for `refunded` removed
- [x] `api/v1` against itself, `v2-required-field` and `v2-unbound-change` give no finding
- [x] Typecheck, lint and tests pass
