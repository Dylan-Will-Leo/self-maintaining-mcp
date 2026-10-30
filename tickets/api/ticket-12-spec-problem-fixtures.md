# Spec problem fixtures

Branch: `feature/api-phase-1--spec-fixtures`, from `epic/api-phase-1`. Phase 1, ticket 12 of 24. Depends on [tool bindings](../archive/api/ticket-11-tool-bindings.md).

## What is the problem we are trying to solve?

Every phase 1 analyser needs a spec that shows its problem and nothing else, or its tests can't prove it finds exactly what it should. Only `api/v1`, `api/v1-drifted` and `api/invalid` exist.

## Who is impacted?

Everyone writing a phase 1 analyser or the phase 1 acceptance test.

## What is the proposed solution?

Add one `api/v2-*` fixture per problem. Each is a copy of `api/v1/openapi.yaml` with one change, plus a `CHANGE.md` that states the change in one line.

## Technical approach

| Fixture | Change from `api/v1` |
|---|---|
| `v2-removed-endpoint` | `deleteOrder` removed |
| `v2-required-field` | `createRefund` body gains a required string `reason` |
| `v2-removed-response-field` | `customer` removed from `components.schemas.Order`, from `properties` and `required` |
| `v2-changed-type` | `Order.totalCents` changes from `integer` to `number` |
| `v2-enum-changes` | `Order.status` enum: `refunded` removed, `cancelled` added. The `listOrders` `status` parameter is unchanged |
| `v2-auth-changed` | `getOrder` gains `security: [{ oauth: [orders:read] }]`, and an `oauth` scheme is added |
| `v2-deprecated-endpoint` | `listOrders` gains `deprecated: true` and `x-sunset: 2026-11-15` |
| `v2-renamed-operation` | `listOrders` renamed `searchOrders`, same method and path |
| `v2-added-endpoint` | `POST /orders/{orderId}/cancel`, `cancelOrder`, added |
| `v2-new-field` | `listOrders` gains an optional `currency` query parameter, enum `[GBP, EUR, USD]` |
| `v2-unbound-change` | `deleteOrder` gains a required `reason` query parameter. Its own `api-bindings.yaml` leaves `delete_order` unbound |

- `info.version` becomes `2.0.0` in every `v2-*` spec, which no analyser reports.
- `v2-unbound-change` breaks the one-change rule with its bindings file. It's the only way to test an unbound operation without adding a fifth operation to `api/v1`, which would change every phase 0 probe test.
- `v2-changelog-only` is left for phase 2 with `changelog-review`.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] Every `v2-*` spec loads with `loadSpec`
- [ ] A test checks each `v2-*` spec differs from `api/v1` only where its `CHANGE.md` says (a structural diff of the parsed documents, ignoring `info.version`)
- [ ] `api/v1` bindings check clean against every `v2-*` spec's `before` (`api/v1`)
- [ ] Typecheck, lint and tests pass
- [ ] `fixtures/README.md` and the plan's fixtures tree updated
