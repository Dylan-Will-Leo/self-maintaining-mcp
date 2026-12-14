# Check code factory phase 4 end to end

Branch: `feature/code-factory-phase-4--acceptance`, from `epic/code-factory-phase-4`. Step 6 of [repeat runs](../../../plans/CODE-FACTORY/REPEAT-RUNS.md). Depends on every other phase 4 ticket.

## What is the problem we are trying to solve?

Each ticket tests its part. Nothing checks that runs repeated on one server behave as the plan says: no duplicate PR, a comment answered, and a scorecard that counts both.

## Who is impacted?

Reviewers of the epic PR, and PIPELINE phase 1, which schedules on top of this.

## What is the proposed solution?

One end-to-end test of the sequence a schedule will run.

## Technical approach

- `src/code-factory/phase-4.e2e.test.ts`, on `reports/loose-schema.json` in a fixture repo through the process tool lister, with the fake model and a fake GitHub that keeps state:
  1. `runCodeFactory` commits and opens a PR.
  2. A second run on the same report, with the PR open, opens no PR and lists the finding as `in-flight`.
  3. A maintainer's comment on the commit; `reviseRun` adds one commit and one reply. A second `reviseRun` answers nothing.
  4. The PR is merged and `recordPullRequestOutcome` runs. `scoreAgents` shows `tool-design`'s work item and its revision, both committed and merged.
  5. The PR is closed unmerged instead, in a second case: the next run lists the finding as `rejected`.
- Mark the plan's steps done.
- The test plays the `factory` command's part itself: it asks the fake GitHub each earlier run's PR state and passes `findingsToSkip`'s result to `runCodeFactory`, and merges the revision's outcomes into the run as `pr-outcome` does. The command code is covered by `factory.test.ts`, `revise.test.ts` and `pr-outcome.test.ts`.

## Definition of done

- [x] The test above passes
- [x] The plan's goals are each met by a step of the test, or the plan says which isn't and why: worked examples from `learn` aren't, since they read a memory repo, and `learn.test.ts` covers them
- [x] Typecheck, lint, build and the relevant tests pass
- [x] CODE-FACTORY `## Steps` and the repeat runs plan updated
