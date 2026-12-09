# The tester sees the new spec

Branch: `feature/open-source--tester-sees-the-new-spec`, from `epic/open-source`. Open source phase, ticket 2. See [`plans/OPEN-SOURCE.md`](../../../plans/OPEN-SOURCE.md).

## What is the problem we are trying to solve?

When a spec report says a tool breaks under the new API spec, the tester has to write a test that fails until the server catches up. But the worktree's `api-snapshot.yaml` still holds the old spec: `moveApiSnapshot` in `src/code-factory/run-code-factory.ts` moves it only after every spec finding is resolved. The tester reads the worktree, finds nothing about the change, and can't write the test.

In the demo rehearsal (`plans/PIPELINE/DEMO.md`), the tester on `create_refund` found no `reason` field and handed the work item to a person. The headline case, an API change fixed by the code factory, never commits.

## How to reproduce?

1. `npm run demo:setup -- --out <dir>`, then steps 1 to 4 of `plans/PIPELINE/DEMO.md` with real models.
2. Expected: a commit making `create_refund` send `reason`.
3. Actual: the `create_refund` work item ends as `needs-person`, with a reason naming the missing `reason` field in `api-snapshot.yaml`.

## Who is impacted?

Every user whose upstream API changes, which is the main reason to run the tool.

## What is the proposed solution?

The tester and specialist on a spec work item see the new spec, not just the old snapshot. The snapshot still moves only once the server has caught up.

## Technical approach

- Give spec work items the new spec, from `deps.api.spec`, as data in the tester and specialist prompts, or as a read-only file the workspace tools can read. Pick one and say why in the PR.
- Leave the rule in `moveApiSnapshot` as it is.
- Record a real tester response for `create_refund` as a fixture, and test the work item commits against it. Recording needs real model calls: ask first, with the count and an estimate.
- Bump the prompt versions and review the snapshots.

## Definition of done

- [x] Tests written first (TDD) and passing: the `create_refund` work item on `reports/api-v2-required-field.json` commits with the recorded response
- [x] A test showing a tool work item's prompt doesn't carry a spec
- [x] Typecheck, lint and the relevant tests pass
- [x] `plans/CODE-FACTORY/OVERVIEW.md` and `plans/PIPELINE/DEMO.md` updated: the demo expects a `create_refund` commit
