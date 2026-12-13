# The agent scorecard

Branch: `feature/code-factory-phase-4--agent-scorecard`, from `epic/code-factory-phase-4`. Step 5 of [repeat runs](../../plans/CODE-FACTORY/REPEAT-RUNS.md).

## What is the problem we are trying to solve?

The code factory's goal is that each specialist gets measurably better: fewer review rounds and more merged commits per work item. The learning loop compares two lessons versions inside its run to decide on a rollback, but nobody can see the numbers. A reviewer approving a memory PR can't tell what the last one did.

## Who is impacted?

Reviewers of learning loop PRs, and whoever decides whether the agents are worth running.

## What is the proposed solution?

A table with one row per agent and skill version: work items, committed, needs a person, dead-lettered, merged, mean review rounds and cost per committed work item. `self-maintaining-mcp scorecard` prints it across server folders. Each learning loop PR shows the agent's rows for its current version and the one before.

## Technical approach

- `scoreAgents(traces, window)` in `src/code-factory/scorecard.ts`, pure, as in the plan's contract. It counts work items by their last trace, and merges from outcome traces. Open PRs count as committed, not merged.
- The learning loop's step 6 (measure) uses `scoreAgents` instead of its own counts, so the PR and the rollback decision use one set of numbers.
- `renderScorecard(scores)` writes a Markdown table for the PR body and the command.
- `src/pipeline/commands/scorecard.ts`: `--server <dir>... [--since] [--until]`, reading each folder's traces through `openTraceStore`. JSON on stdout, as every command does.

## Definition of done

- [ ] Tests written first (TDD) and passing: `scoreAgents` on fixture traces with committed, merged, closed, needs-person and dead-lettered work items across two skill versions
- [ ] No traces in the window gives no rows, not zero rows that read as failure
- [ ] The learning loop's rollback tests pass unchanged on `scoreAgents`
- [ ] A learning loop PR body holds the agent's rows
- [ ] Typecheck, lint, build and the relevant tests pass
- [ ] CODE-FACTORY `### Learning loop` step 6 and `## Types`, the PIPELINE CLI table, `.claude/MAP.md` and `.claude/CLAUDE.md` updated
