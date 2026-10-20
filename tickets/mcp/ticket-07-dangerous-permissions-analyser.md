# `dangerous-permissions` analyser

Branch: `feature/adapt-phase-1--dangerous-permissions-analyser`, from `epic/adapt-phase-1`. Phase 1, ticket 7 of 10. Depends on [run adapt](../archive/mcp/ticket-02-run-adapt.md).

## What is the problem we are trying to solve?

A wildcard scope or a write scope on a read-only user means a leaked key or a misled agent can call tools it never needed, `delete_order` included. Least privilege isn't checked anywhere.

## Who is impacted?

MCP server maintainers. Through them, their customers' data.

## What is the proposed solution?

Flag wildcard scopes, and write scopes held by users who only ever read. Suggest the exact scopes the user actually needs.

## Technical approach

- `src/mcp/analysers/dangerous-permissions.ts` exports `createDangerousPermissionsAnalyser()`. Category `security`.
- A tool is read-only when its `annotations.readOnlyHint` is `true`. A tool without annotations counts as a write tool.
- Rules. Both rules for one user go into one finding:

  | Rule | Urgency | Evidence |
  |---|---|---|
  | A scope is `tools:*` | `high` | `permissions`, ref `grants[i].scopes`, detail `tools:* covers N tools, including destructive delete_order` |
  | The grant covers a write tool, the user made at least one call in the window, and every call was to a read-only tool | `medium` | `logs`, ref `<userId>`, detail `0 of N calls to write tools` |

- `urgency` is the higher of the rules that fired. `confidence` is `1`. The suggestion lists the scopes the user actually used: `Replace tools:* with tools:get_order and tools:list_orders`.
- The second rule needs at least one call. A user with no calls belongs to `unused-permissions`, and an empty log mustn't produce findings here.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `mcp/healthy` + `config/wildcard-grant` + `logs/healthy` gives exactly one `high` finding, for `support-bot`, with both evidence lines, and a suggestion naming `tools:get_order` and `tools:list_orders`
- [ ] `config/healthy` + `logs/healthy` gives no findings
- [ ] `config/healthy` + `logs/unused-tool` gives no findings: `alice` stops calling `delete_order` but still writes with `create_refund`
- [ ] Typecheck, lint and tests pass
