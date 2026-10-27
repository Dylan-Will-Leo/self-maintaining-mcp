# Tool bindings

Branch: `feature/api-phase-1--tool-bindings`, from `epic/api-phase-1`. Phase 1, ticket 11 of 24. Depends on [load spec](../archive/api/ticket-02-load-spec.md).

## What is the problem we are trying to solve?

A finding about an operation is only actionable when it names the MCP tools that call it. Nothing records which tools call which operations, so the spec agent can't tell a breaking change that fails `get_order` now from one on an operation nothing uses.

## Who is impacted?

- MCP server maintainers, who need to know which tools to change.
- `CODE-FACTORY`, which routes a finding by the tools it affects.

## What is the proposed solution?

Add `api-bindings.yaml` next to `server.yaml`. It lists the operations each tool calls and is checked against the spec snapshot and the server's tools.

## Technical approach

- `src/api/tool-bindings.ts`:
  - `ToolBindingsSchema` and `ToolBindings`, as in the plan's types.
  - Each tool appears at most once, and each `operations` list is non-empty and has no duplicates.
- `checkBindings(bindings, spec, tools)` returns the bindings resolved to `Operation`s, as `ReadonlyMap<string, readonly string[]>`: each operation key to its bound tools, sorted.
  - It throws `InvalidBindings` (in `src/api/invalid-bindings.ts`) naming the first binding whose operation isn't in `spec`, by `operationId` or operation key, or whose tool isn't in `tools`.
  - A tool with no binding is allowed: not every tool calls the API.
- `fixtures/api/v1/api-bindings.yaml` binds the four `mcp/healthy` tools:
  - `get_order` to `getOrder`
  - `list_orders` to `listOrders`
  - `create_refund` to `getOrder` and `createRefund`
  - `delete_order` to `deleteOrder`
- `test/fixtures.ts` gains `loadBindingsFixture(name)`.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `api/v1` bindings check clean against `api/v1` and the `mcp/healthy` tools, and `getOrder` maps to `create_refund` and `get_order`
- [ ] An unknown operation, an unknown tool, a duplicate tool and an empty `operations` list each fail with a reason naming it
- [ ] Binding by operation key (`GET /orders/{}`) resolves the same as by `operationId`
- [ ] Typecheck, lint and tests pass
- [ ] `fixtures/README.md` updated
