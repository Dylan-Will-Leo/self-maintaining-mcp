# Word `new-fields` findings for removed enum values and nested fields

Branch: `feature/api-phase-1--new-fields-wording`, from `epic/api-phase-1`. Phase 1, ticket 26. Follows the [phase 1 acceptance](../archive/api/ticket-24-phase-1-acceptance.md).

## What is the problem we are trying to solve?

The phase 1 demo report (`renderSpecReport` for `v2-enum-changes`) shows two wording faults in `new-fields` findings:

- **Wrong verb:** every title starts "Operation `x` widened:", including when the only change is a removed response enum value. That narrows what the API returns, so "widened" reads as wrong.
- **Field name loses its path:** `fieldName` keeps only the last segment of the location. `breaking-responses` names the same `listOrders` field `orders[].status`, while `new-fields` names it `status`. The two findings sit next to each other in the report.

## How to reproduce?

1. On `epic/api-phase-1`, run `npx vitest run src/api/run-spec-agent.e2e.test.ts`.
2. Read the `renderSpecReport_enumChanges_rendersTheDemoReport` snapshot.
3. Expected: the `listOrders` low finding names `orders[].status`, and its title doesn't say "widened". Actual: `Operation \`listOrders\` widened: \`status\` no longer returns "refunded".`

## Who is impacted?

Anyone reading a spec report, including the phase 1 demo, and `CODE-FACTORY`, which gets the suggestion text as the change to make.

## Why it's important or urgent?

The report is the phase 1 demo output. Wrong wording, and one field shown under two names, cost trust in correct findings. Fixing it now keeps the phase 2 model step from building on the old wording.

## Signals

Found reviewing the snapshot in PR 122.

## What is the proposed solution?

`new-fields` titles say what changed without calling a removal a widening. Response fields are named by their full path, the same way `breaking-responses` names them.

## Technical approach

- `src/api/analysers/new-fields.ts`:
  - Title: replace "widened" with "changed". Each phrase already says what happened (`new`, `accepts`, `no longer returns`), so the lead-in only needs to be neutral.
  - `fieldName`: name response body fields by path (`orders[].status`). Name parameters by the parameter name, as now.
- Share the path helper: move `fieldPath` from `breaking-responses.ts` into a module both analysers import, so the two always agree.
- Update the inline snapshot in `src/api/run-spec-agent.e2e.test.ts` and the expectations in `new-fields.test.ts`.

## Out of scope

- The evidence `detail` formats, which differ between analysers (`enum-added: "cancelled"` vs `enum value "refunded" removed`). They are a separate cleanup if wanted.
- Which changes `new-fields` reports. This ticket changes wording only.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `v2-enum-changes` gives a `listOrders` `new-fields` finding that names `orders[].status` and doesn't say "widened"
- [ ] `v2-new-field` and `v2-added-endpoint` findings still read correctly, and `v1` against itself still gives no findings
- [ ] `breaking-responses` and `new-fields` name a response field with the same path helper
- [ ] Demo snapshot in `run-spec-agent.e2e.test.ts` reviewed and updated
- [ ] Typecheck, lint and tests pass
- [ ] `plans/API/OVERVIEW.md` updated if the `new-fields` row's wording changes
