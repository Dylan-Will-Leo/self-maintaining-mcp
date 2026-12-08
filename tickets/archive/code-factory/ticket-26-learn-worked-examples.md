# `learn` proposes worked examples

Branch: `feature/code-factory-phase-4--learn-worked-examples`, from `epic/code-factory-phase-4`. Step 1 of [repeat runs](../../../plans/CODE-FACTORY/REPEAT-RUNS.md).

## What is the problem we are trying to solve?

Phase 3 built the `add-example` proposal ([ticket 21](ticket-21-worked-examples.md)), but `runLearningLoop` proposes examples only when it is given `deps.examples`, and the `learn` command never passes it. From the CLI, a specialist never gets a worked example.

## How to reproduce?

1. Run `learn --agent tool-design` on a server folder whose traces hold a work item approved in its first review round and merged with no comments.
2. Expected: an `add-example` proposal. Actual: none, and none in the dropped list.

## Who is impacted?

Specialists, which miss the example of what people accept, and whoever runs `learn`.

## What is the proposed solution?

`learn` passes the server checkouts of its `--server` folders, so the learning loop can read each merged diff and propose examples.

## Technical approach

- `src/pipeline/commands/learn.ts` builds `examples` from each `--server` folder's `pipeline.repo` and a `GitClient` over it, keyed by server name (`server.yaml` `name`). `ExampleDeps.serverRepo` becomes `serverRepos`, a map, since one `learn` reads traces from several servers.
- Only specialists get examples. For `tester` and `reviewer`, `examples` stays unset.
- A server folder whose repo is missing its commit, for example a shallow clone, gives no example for that work item, with the reason in the dropped list. `GitClient.show` returns `undefined` for a commit the repo lacks.

## Definition of done

- [x] Tests written first (TDD) and passing: `learn` on a fixture server folder with one clean merged work item proposes one `add-example`, with the fake model and GitHub
- [x] `learn --agent reviewer` passes no `examples`
- [x] A missing commit is dropped with its reason
- [x] Typecheck, lint, build and the relevant tests pass
- [x] PIPELINE CLI table's `learn` row says it proposes worked examples
