# The `revise` command

Branch: `feature/code-factory-phase-4--revise-command`, from `epic/code-factory-phase-4`. Step 4 of [repeat runs](../../plans/CODE-FACTORY/REPEAT-RUNS.md). Depends on [`reviseRun`](ticket-28-revise-run.md).

## What is the problem we are trying to solve?

`reviseRun` is a library function. A person, or later a schedule, needs a command that runs it on one run.

## Who is impacted?

Whoever runs the agents on a server.

## What is the proposed solution?

`self-maintaining-mcp revise --server <dir> --run <runs/id.json>` revises the run's PR and prints a JSON summary: commits, replies, skipped comments and cost. It exits `1` when a revision was dead-lettered.

## Technical approach

- `src/pipeline/commands/revise.ts`, registered in `src/bin.ts`. Its dependencies come from `createCodeFactoryDeps`, as `factory` does. It always needs `GITHUB_TOKEN`; there is no dry run, since the point is to push and reply.
- The run file is parsed with `CodeFactoryRunSchema`. The revision is written to `runs/<id>-revision-<n>.json`, where `n` counts earlier revisions of that run.
- `pr-outcome` reads revision files with their run, so their outcome traces count.

## Definition of done

- [ ] Tests written first (TDD) and passing: `revise` on a fixture run with one maintainer comment writes `runs/<id>-revision-1.json` and prints its summary, with the fake model and GitHub
- [ ] No `GITHUB_TOKEN` exits `1` with the message; a missing run file exits `1`; a bad flag exits `2`
- [ ] `pr-outcome` records outcomes for a revision's commits
- [ ] Typecheck, lint, build and the relevant tests pass
- [ ] PIPELINE CLI table, `.claude/MAP.md` and `.claude/CLAUDE.md` updated
