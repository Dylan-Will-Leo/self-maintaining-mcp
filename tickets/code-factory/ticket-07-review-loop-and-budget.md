# Review loop and run budget

Branch: `feature/code-factory--review-loop-and-budget`, from `epic/code-factory`. Ticket 7 of 17. Depends on [`tool-design` end to end](ticket-06-tool-design-end-to-end.md).

## What is the problem we are trying to solve?

A reviewer that can only approve or reject wastes good changes that need one more fix. A run without limits can loop forever or spend without bound. A work item that fails must not stop the others.

## Who is impacted?

Whoever pays for the model calls, and maintainers waiting for the PR.

## What is the proposed solution?

The reviewer can send a work item back to the specialist a few times. Each run has a work item and cost budget. A work item that runs out of rounds or budget is dead-lettered, and the run carries on.

## Technical approach

- In the work item graph, `changes-requested` sends the reviewer's comments back to `specialist.change`, then `tester.verify` and `reviewer.review` run again, up to `maxReviewRounds` (default 3).
- The run budget is checked before each work item and each model call:
  - `maxWorkItems`: default 10;
  - `maxCostUsd`: default 5, from model usage metadata and a per-model price in `AgentConfig`.
  - Work items left when the budget runs out are listed in the PR as not attempted.
- The shared `DeadLetter` gains a variant `{ method: 'work-item'; agent; step; workItem }`. Failed and exhausted work items write one, through `deps.deadLetters`.
- Before the next work item starts, a dead-lettered work item's changes are removed from the worktree with `git checkout -- .` and `git clean`, so they never reach a commit.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] A review that asks for changes once, then approves, gives one commit with `reviewRounds: 2`
- [ ] A work item that runs out of review rounds is dead-lettered, its changes are gone, and the run still opens a PR for the other work items
- [ ] A run over `maxWorkItems` or `maxCostUsd` stops starting work items, and lists the rest in the PR as not attempted (`it.each`)
- [ ] A `work-item` dead letter matches `DeadLetterSchema`
- [ ] Typecheck, lint and tests pass
- [ ] The budget and dead letter rules in `plans/CODE-FACTORY/OVERVIEW.md` and `plans/MCP/OVERVIEW.md` updated
