# `api-coverage` specialist

Branch: `feature/code-factory--api-coverage-specialist`, from `feature/code-factory--api-compatibility-specialist`. Ticket 13 of 17. Stacked on [`api-compatibility`](../archive/code-factory/ticket-12-api-compatibility-specialist.md) because both change spec report intake and `ROUTES`.

## What is the problem we are trying to solve?

When the API adds operations or fields, the MCP server doesn't offer them, so agents can't use them. The spec agent reports them as `low` findings, but nothing exposes them.

## Who is impacted?

Agents that could do more with the server, and maintainers who want it to keep up with the API.

## What is the proposed solution?

A specialist that exposes new operations as task-shaped tools or extends existing tools with new fields. It also drops response enum values the API no longer returns.

## Technical approach

- `ROUTES` gains `new-operations` and `new-fields`.
- `memory/agents/api-coverage/SKILL.md`, with skills `new-operations.md` and `new-fields.md`:
  - Prefer extending an existing tool to adding one.
  - A new tool follows the `tool-design` playbooks: verb_noun name, a description, typed parameters, `readOnlyHint` on reads.
  - Add the tool binding to `api-bindings.yaml`.
- These are `low`, so they run after every higher-urgency work item, within the run budget.
- Report fixtures: `api/v2-added-endpoint` (`cancelOrder`), `api/v2-new-field` (`currency` filter on `listOrders`), and `api/v2-enum-changes` for the removed response value.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `v2-added-endpoint` and `v2-new-field` each give one commit with a new or extended tool and its binding, and rerunning `runSpecAgent` no longer reports them (`it.each`)
- [ ] `v2-enum-changes` drops `refunded` from the server's status enum, in a commit separate from the breaking `cancelled` change
- [ ] Every new tool passes the `tool-schema` rules on rerun
- [ ] Every file under `memory/agents/api-coverage/` parses
- [ ] Typecheck, lint and tests pass
- [ ] The specialists table in `plans/CODE-FACTORY/OVERVIEW.md` still matches
