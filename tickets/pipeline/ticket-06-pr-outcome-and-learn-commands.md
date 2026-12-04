# `pr-outcome` and `learn` commands

Branch: `feature/pipeline-phase-0--pr-outcome-and-learn`, from `epic/pipeline-phase-0`. Phase 0, ticket 6 of 8. Depends on [factory command](../archive/pipeline/ticket-05-factory-command.md) and the code factory's [fixture check](../archive/code-factory/ticket-19-fixture-check.md).

## What is the problem we are trying to solve?

The learning loop learns from traces and PR outcomes, but nothing records an outcome once a PR closes, and `runLearningLoop` only runs in tests. Specialists never get better outside a test.

## Who is impacted?

The code factory's agents, and the maintainers who review the lesson PRs.

## What is the proposed solution?

- `self-maintaining-mcp pr-outcome --server <dir> --run <runs/id.json>` records the run's PR outcome in its traces once the PR is merged or closed. While the PR is open it records nothing and exits `0`.
- `self-maintaining-mcp learn --agent <name> --repo <path> --github-repo <owner/name> [--server <dir>]...` runs the learning loop for one agent over the traces of the given server folders, and opens a lesson PR on this repo.

## Technical approach

- `src/pipeline/commands/pr-outcome.ts`: parse the run file with a `CodeFactoryRun` schema exported from `src/code-factory/index.ts`, then `recordPullRequestOutcome` with the folder's trace sink and the `secret-exposure` rules from settings.
- `src/pipeline/commands/learn.ts`: read traces from each `--server` folder's work history, then `runLearningLoop` with the `learner` model, `createFileMemoryStore` on `--repo`'s `memory/` and the code factory's fixture check.
- Both reuse `createCodeFactoryDeps` from ticket 05 for git, GitHub and models.
- `--agent` is checked against `MemoryAgent` names; an unknown one exits `2`.

## Definition of done

- [ ] Tests written first (TDD), in process with `fake-github` and the fake model
- [ ] `pr-outcome` on a merged fake PR writes one outcome trace per committed work item; on an open PR it writes none
- [ ] `learn` on fixture traces with a recurring review comment opens one draft lesson PR on a memory repo fixture
- [ ] `learn` with no patterns makes no model call and opens no PR
- [ ] Typecheck, lint and the relevant tests pass
- [ ] PIPELINE CLI table updated
