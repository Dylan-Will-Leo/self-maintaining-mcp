# API phase 1 acceptance

Branch: `feature/api-phase-1--phase-1-acceptance`, from `feature/api-phase-1--moved-operations` until 25 is merged into `epic/api-phase-1`. Phase 1, ticket 24 of 24. Depends on tickets 16 to 23 and [25](ticket-25-moved-operations.md).

## What is the problem we are trying to solve?

Each analyser is tested alone, but the plan's precision goal is about the whole run: `api/v1` against itself yields zero findings, and each phase 1 fixture yields exactly its findings, with no analyser firing on another's fixture.

## Who is impacted?

Everyone building phase 2 on the spec agent, and anyone demoing phase 1.

## What is the proposed solution?

Add the default phase 1 analyser list and one end-to-end test over every fixture.

## Technical approach

- `src/api/analysers/index.ts` exports `phase1SpecAnalysers()`, the eight phase 1 analysers with default options.
- `src/api/run-spec-agent.e2e.test.ts` uses `it.each` over this matrix. Each case runs `runSpecAgent` with `before` `api/v1`, the fixture as `after`, the `mcp/healthy` tools, and the clock at `2026-10-26T00:00:00Z`:

  | `after` | Expected findings (`analyser` → target, urgency) |
  |---|---|
  | `v1` | none |
  | `v2-removed-endpoint` | `removed-operations` → `deleteOrder`, critical |
  | `v2-required-field` | `breaking-requests` → `createRefund`, critical |
  | `v2-removed-response-field` | `breaking-responses` → `getOrder`, `listOrders`, critical |
  | `v2-changed-type` | `breaking-responses` → `getOrder`, `listOrders`, critical |
  | `v2-enum-changes` | `breaking-responses` → `getOrder`, `listOrders`, critical; `new-fields` → `getOrder`, `listOrders`, low |
  | `v2-auth-changed` | `auth-changes` → `getOrder`, critical |
  | `v2-deprecated-endpoint` | `deprecated-operations` → `listOrders`, high |
  | `v2-renamed-operation` | `renamed-operations` → `listOrders`, critical |
  | `v2-moved-operation` | `renamed-operations` → `listOrders`, critical |
  | `v2-added-endpoint` | `new-operations` → `cancelOrder`, low |
  | `v2-new-field` | `new-fields` → `listOrders`, low |
  | `v2-unbound-change` (its own bindings) | `breaking-requests` → `deleteOrder`, medium |

- One more case checks `renderSpecReport` for `v2-enum-changes` against an inline snapshot. This is the demo output.

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] Every row of the matrix passes, comparing the exact set of `(analyser, target, urgency)`
- [x] `renderSpecReport` snapshot reviewed and committed
- [x] Typecheck, lint and tests pass
- [x] `plans/API/OVERVIEW.md` step 6 marked done, and the analysers tables match what was built
