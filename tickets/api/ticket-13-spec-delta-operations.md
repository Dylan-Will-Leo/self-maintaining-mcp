# Spec delta: operations

Branch: `feature/api-phase-1--spec-delta-operations`, from `epic/api-phase-1`. Phase 1, ticket 13 of 24. Depends on [tool bindings](../archive/api/ticket-11-tool-bindings.md) and [spec problem fixtures](../archive/api/ticket-12-spec-problem-fixtures.md).

## What is the problem we are trying to solve?

Every phase 1 analyser asks the same first question: which operations were removed, added, or kept but changed? If each analyser diffed the specs itself, they'd disagree on what counts as the same operation, and a rename would be reported as a removal by one analyser and a change by another.

## Who is impacted?

Every phase 1 analyser, and the precision goal: an unchanged API produces zero findings.

## What is the proposed solution?

Compute the operation level of `SpecDelta` once, for the orchestrator to hand to every analyser.

## Technical approach

- `src/api/spec-delta.ts` exports `computeSpecDelta(before, after, bindings): SpecDelta`. Here `bindings` is the map from `checkBindings`. The `SpecDelta`, `OperationDelta` and `FieldChange` types are as in the plan.
- Matching, in this order:
  1. By `operationId`.
  2. The rest by operation key, so path parameter names are ignored.
  3. Unmatched operations in `before` are `removed`, with their bound tools. Unmatched ones in `after` are `added`.
- An operation matched by key whose `operationId` changed keeps `previous` with the old id. `renamed-operations` reads it from there.
- This ticket fills `security`, `deprecated` and `servers`. `parameters`, `requestBody` and `responses` stay empty until [schema changes](ticket-14-spec-delta-schemas.md).
  - `security` compares the effective requirements: the operation's own, else the document's. Each requirement set is one canonical JSON value: `removed`, `added`, or `type-changed` for the same scheme name with a different scheme definition.
  - `deprecated` is true only when `before` wasn't deprecated and `after` is.
  - `servers` compares URLs: `removed` and `added`.
- `matched` holds only operations with at least one difference, including an `operationId` change. It's sorted by operation key. `added` and `removed` are in spec order.
- `tools` on each delta comes from the bindings, keyed by the `before` operation.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `api/v1` against itself is an empty delta
- [ ] `v2-removed-endpoint` gives `deleteOrder` removed with tool `delete_order`. `v2-added-endpoint` gives `cancelOrder` added
- [ ] `v2-renamed-operation` gives one matched delta with `previous.operationId` `listOrders` and nothing removed or added
- [ ] `v2-auth-changed` gives a `security` change on `getOrder` only. `v2-deprecated-endpoint` gives `deprecated` on `listOrders` only
- [ ] A spec with a path parameter renamed (`{orderId}` to `{id}`) matches every operation and gives an empty delta
- [ ] Typecheck, lint and tests pass
