# `api-coverage` specialist

Branch: `feature/code-factory-phase-1--api-coverage-specialist`, from `feature/code-factory-phase-1--api-compatibility-specialist`. Ticket 13 of 17. Stacked on [`api-compatibility`](ticket-12-api-compatibility-specialist.md) because both change spec report intake and `ROUTES`.

## What is the problem we are trying to solve?

When the API adds operations or fields, the MCP server doesn't offer them, so agents can't use them. The spec agent reports them as `low` findings, but nothing exposes them.

## Who is impacted?

Agents that could do more with the server, and maintainers who want it to keep up with the API.

## What is the proposed solution?

A specialist that exposes new operations as task-shaped tools or extends existing tools with new fields. It also drops response enum values the API no longer returns.

## Technical approach

- `ROUTES` already sends `new-operations`, `new-fields` and `undocumented-operations` to `api-coverage`, since ticket 12.
- `memory/agents/api-coverage/SKILL.md`, with skills `new-operations.md` and `new-fields.md`:
  - Prefer extending an existing tool to adding one.
  - A new tool follows the `tool-design` playbooks: verb_noun name, a description, typed parameters, `readOnlyHint` on reads.
  - Add the tool binding to `api-bindings.yaml`.
- These are `low`, so they run after every higher-urgency work item, within the run budget.
- Report fixtures: `api/v2-added-endpoint` (`cancelOrder`), `api/v2-new-field` (`currency` filter on `listOrders`), and `api/v2-enum-changes` for the removed response value.

## Out of scope

- `v2-enum-changes` end to end, for the reason ticket 12 left out the other response fixtures. `mcp/healthy` serves its own data rather than calling the API, so a response enum has nothing to mirror, and the `refunded` status is the server's own. Its findings also come in pairs, on `getOrder` and `listOrders`, fixed by one change to the shared `Order` type, so the second work item of each pair can't show a failing test. A fixture server that calls the fake API would cover both tickets' response fixtures.

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] `v2-added-endpoint` and `v2-new-field` each give one commit with a new or extended tool and its binding, and rerunning `runSpecAgent` no longer reports them (`it.each`)
- [x] Every new tool passes the `tool-schema` rules on rerun
- [x] Every file under `memory/agents/api-coverage/` parses
- [x] Typecheck, lint and tests pass
- [x] The specialists table in `plans/CODE-FACTORY/OVERVIEW.md` still matches
