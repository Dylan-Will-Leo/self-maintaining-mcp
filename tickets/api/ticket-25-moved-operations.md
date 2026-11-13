# Report operations that moved path but kept their `operationId`

Branch: `feature/api-phase-1--moved-operations`, from `epic/api-phase-1`. Phase 1, ticket 25. Extends [`renamed-operations`](../archive/api/ticket-22-renamed-operations-analyser.md).

## What is the problem we are trying to solve?

An operation that moves to a new path but keeps its `operationId` gets no finding from any phase 1 analyser. `SpecDelta` matches operations by `operationId` first, so the move counts as matched, not removed and added. `computeSpecDelta` keeps matched operations whose key changed, but no analyser reads that change.

The bindings still resolve, because they name the operation by id. The MCP server's HTTP calls still go to the old path, so every call fails. This is the usual way a well-run API moves an endpoint.

## How to reproduce?

1. On `epic/api-phase-1`, take `fixtures/api/v1/openapi.yaml` and change the path `/orders` to `/purchases`, keeping `operationId: listOrders`.
2. Run `runSpecAgent` with `before` `api/v1`, that spec as `after`, the `api/v1` bindings, the `mcp/healthy` tools and all six phase 1 analysers.
3. Expected: one `critical` finding on `listOrders` naming `list_orders` and the new path. Actual: `findings` is `[]`.

## Who is impacted?

MCP server maintainers, whose bound tools break with no warning, and `CODE-FACTORY`, which gets no finding to act on.

## Why it's important or urgent?

It's a silent false negative on a breaking change, which the precision goal of phase 1 doesn't allow. It should land before the [phase 1 acceptance](ticket-24-phase-1-acceptance.md) so its matrix covers it.

## Signals

Found reviewing PR 115. Its commit notes the case ("an operation that moves path but keeps its operationId is matched by id, so it is neither removed nor a candidate here") but no analyser picks it up.

## What is the proposed solution?

`renamed-operations` also reports a matched operation whose path changed: the operation moved, and every tool bound to it must call the new path.

## Technical approach

- `src/api/analysers/renamed-operations.ts`: add a moved finding for each `delta.matched` entry whose `previous.key` differs from `operation.key`.
  - Target: the operation's id, else its previous key, named as `removed-operations` names it.
  - Urgency `critical` when bound, `medium` when not. Confidence `1`.
  - Evidence: `spec` at the new operation pointer, detail `"GET /orders" → "GET /purchases"`, then one `config` entry per bound tool.
  - Suggestion: point the bound tools at the new path.
- An operation with a new id and a new path matches by neither, so it stays a removed and added pair and the existing moved candidate covers it.
- Path parameter renames don't count: keys already blank parameter names, so `/orders/{id}` → `/orders/{orderId}` has the same key.
- The method is part of the key, so `GET` → `POST` on the same id is also reported as moved. Say so in the title rather than treat it separately.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] An inline spec moving `GET /orders` to `GET /purchases` with `operationId: listOrders` kept gives one `critical` finding on `listOrders` naming `list_orders` and `GET /purchases`, confidence `1`
- [ ] The same spec with `list_orders` unbound gives `medium`
- [ ] Renaming a path parameter only (`/orders/{orderId}` → `/orders/{id}`) gives no finding
- [ ] `api/v1` against itself, and every `v2-*` fixture, give no moved finding
- [ ] Typecheck, lint and tests pass
- [ ] `plans/API/OVERVIEW.md` analyser table row for `renamed-operations` covers moved operations
