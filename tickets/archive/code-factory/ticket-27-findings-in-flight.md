# Skip findings already in flight or rejected

Branch: `feature/code-factory-phase-4--findings-in-flight`, from `epic/code-factory-phase-4`. Step 2 of [repeat runs](../../../plans/CODE-FACTORY/REPEAT-RUNS.md).

## What is the problem we are trying to solve?

Each `factory` run starts from the reports alone. Run it weekly and, while last week's PR waits for review, this week's run fixes the same findings again and opens a second PR. Once a person closes a PR to say no, the next run proposes the same change again.

## Who is impacted?

Maintainers of the MCP server, who would review duplicate PRs, and PIPELINE phase 1, which can't schedule `run` until this is fixed.

## What is the proposed solution?

Before it builds work items, `factory` looks at the server folder's earlier runs. It skips findings committed in a PR that is still open, and findings in a PR closed without merging. The summary and the PR description list what was skipped and which PR holds each one. `--include-rejected` runs the rejected ones again.

## Technical approach

- `buildWorkItems(reports, { skip })` in `src/code-factory/intake.ts`: `skip` is a map from finding id to `{ reason: 'in-flight' | 'rejected'; pullRequest: string }`. Skipped findings go in a new `Intake.skipped`, not in `needsPerson`.
- `findingsToSkip(runs, statuses, { includeRejected })`, pure, in `src/code-factory/`: from each run's committed work items and its PR's state.
- The `factory` command reads `runs/*.json`, parsed with `CodeFactoryRunSchema` (added here, in `src/code-factory/code-factory-run.ts`; the web UI's [ticket 17](../../pipeline/ticket-17-report-pages.md) reuses it). `runs/` is listed through a `glob` dependency, and only `<16 hex>.json` files count, so revision files are left out. It asks `GitHubClient.getPullRequest` for each run with a `pullRequest`. A dry run reads no token, so it skips nothing, and says so in its summary's `skippedNotChecked`.
- `CodeFactoryRun` gains `skipped`, which defaults to none when an older run file parses. The PR description gets a "Skipped" section.
- A finding in a merged PR is not skipped.

## Definition of done

- [x] Tests written first (TDD) and passing: with an open PR holding a committed finding, a second run on the same report has no work item for it and lists it as `in-flight`
- [x] A closed, unmerged PR's finding is `rejected`; with `--include-rejected` it is a work item again
- [x] A merged PR's finding, and a finding in a dead-lettered work item, are not skipped
- [x] A dry run skips nothing and its summary says why
- [x] Typecheck, lint, build and the relevant tests pass
- [x] CODE-FACTORY `### buildWorkItems` contract and `## Types`, and the PIPELINE `factory` row, updated
