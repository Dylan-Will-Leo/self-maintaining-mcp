# `renamed-operations` analyser

Branch: `feature/api-phase-1--renamed-operations`, from `epic/api-phase-1`. Phase 1, ticket 22 of 24. Depends on [`removed-operations`](ticket-17-removed-operations-analyser.md).

## What is the problem we are trying to solve?

A renamed operation breaks every binding and generated client that names it by `operationId`, even when its path still works. And a rename that also moves the path looks like one removal and one addition, which sends the maintainer to delete a tool that should only be repointed.

## Who is impacted?

MCP server maintainers, and `CODE-FACTORY`, which would otherwise remove a tool and propose a new one.

## What is the proposed solution?

Report operations renamed in place. Also flag a removed and an added operation that look like the same operation moved, so the maintainer checks before removing anything.

## Technical approach

- `src/api/analysers/renamed-operations.ts`, category `compatibility`, rules only in phase 1. The model step that confirms candidates comes in phase 2.
- In-place renames: each `delta.matched` entry whose `previous.operationId` differs from `operation.operationId`.
  - Target: the old id.
  - Urgency `critical` when bound, `medium` when not. Confidence `1`.
  - Suggestion: update `api-bindings.yaml` and any client code to the new id.
- Moved candidates: a `delta.removed` and a `delta.added` operation with the same method and the same number of path segments, differing in exactly one non-parameter segment.
  - Target: the removed operation. Confidence `0.6`.
  - Urgency as above.
  - `removed-operations` still reports the removal. Both findings target the same operation, so `mergeFindings` links them through `related`.

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] `v2-renamed-operation` gives one `critical` finding on `listOrders` naming `list_orders` and `searchOrders`
- [x] An inline spec moving `GET /orders` to `GET /purchases` gives one candidate with confidence `0.6`, related to the `removed-operations` finding
- [x] `api/v1` against itself, `v2-removed-endpoint` and `v2-added-endpoint` give no finding
- [x] Typecheck, lint and tests pass
