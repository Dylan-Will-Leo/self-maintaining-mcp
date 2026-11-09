# Spec delta: schema changes

Branch: `feature/api-phase-1--spec-delta-schemas`, from `epic/api-phase-1`. Phase 1, ticket 14 of 24. Depends on [spec delta: operations](ticket-13-spec-delta-operations.md).

## What is the problem we are trying to solve?

Most breaking changes sit inside an operation: a parameter that became required, a body field with a new type, a response field that's gone. `SpecDelta` matches operations but doesn't yet say what changed inside them.

## Who is impacted?

`breaking-requests`, `breaking-responses` and `new-fields`, which read only these changes.

## What is the proposed solution?

Fill `parameters`, `requestBody` and `responses` on each matched operation with every field-level change, each with a location and its before and after values. The delta only records changes. Whether a change breaks anything is decided by the analysers.

## Technical approach

- `src/api/schema-diff.ts` exports `diffSchemas(before, after, location): FieldChange[]`. It walks two resolved schemas:
  - Properties: `removed` or `added`.
  - `required`: a property newly in the list is `required`, one that left it is `optional`.
  - `type`: `type-changed`.
  - `enum`: one `enum-removed` or `enum-added` per value.
  - Array `items`, recursively.
  - `allOf`, `oneOf` and `anyOf`: see [Review follow-up](#review-follow-up).
  - `before` and `after` are canonical JSON.
- **Circular schemas:** `loadSpec` dereferences with `circular: true`, so the walk keeps a set of visited `before`/`after` pairs and stops at a repeat.
- Parameters:
  - Merge path-level and operation-level parameters, with operation level overriding by `in` and `name`.
  - Match them by `in` and `name`. Path parameters match by position instead, since their names are ignored.
  - A removed or added parameter is one change. `required` toggles and schema changes are diffed as above.
  - Location: `<operation pointer>/parameters/<in>/<name>`. A JSON pointer by array index would shift when a parameter is added, so this is a stable path in pointer syntax. Recorded as a deviation in the plan's `FieldChange` comment.
- Request body:
  - `required` toggling is a `required` or `optional` change at `/requestBody`.
  - Each media type in both specs is diffed. A media type in only one is `removed` or `added`.
- Responses: each status code in both specs is diffed by media type, as for the request body. A status in only one is `removed` or `added` at `/responses/<status>`.
- Locations use `after` for everything but removals, as in the plan.

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] `api/v1` against itself is still an empty delta
- [x] `v2-required-field` gives `added` and `required` for `reason` on `createRefund`'s body, and nothing else
- [x] `v2-removed-response-field` gives `removed` and `optional` for `customer` on `getOrder` and `listOrders` 200, through the shared `Order` `$ref`
- [x] `v2-changed-type`, `v2-enum-changes` and `v2-new-field` each give only their change
- [x] A self-referencing schema (`Order.parent: $ref Order`) diffs without looping
- [x] Typecheck, lint and tests pass
- [x] `plans/API/OVERVIEW.md` `FieldChange.location` comment updated

## Review follow-up

Found while preparing the PR, fixed on the same branch:

- **`allOf`, `oneOf` and `anyOf` were not walked**, so a change inside a composed schema was missed. `diffSchemas` now walks all three. Identical members pair first, so a reorder is no change. The remaining members pair in order and are diffed at `<schema>/<keyword>/<index>`. Extra members are `removed` (index in `before`) or `added` (index in `after`).
- **Limitation:** a member that is edited and reordered in the same change shows as a removal and an addition, not a change.
- **Kept as designed:** `required` changes are per property at the property pointer, as this ticket specifies, rather than one change on the `required` array as the plan's example finding shows. Analysers that quote the array pointer in evidence derive it from the property pointer.
