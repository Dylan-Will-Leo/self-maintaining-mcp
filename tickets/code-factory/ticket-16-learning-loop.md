# Learning loop

Branch: `feature/code-factory--learning-loop`, from `epic/code-factory`. Ticket 16 of 17. Depends on [traces and PR outcomes](../archive/code-factory/ticket-14-traces-and-pr-outcomes.md) and [server memory](../archive/code-factory/ticket-15-server-memory.md).

## What is the problem we are trying to solve?

Specialists make the same mistakes run after run, because nothing feeds review comments and PR outcomes back into their skills and lessons. They need to improve from their own history, without changing their behaviour unreviewed.

## Who is impacted?

Maintainers who keep leaving the same review comments, and whoever pays for wasted review rounds.

## What is the proposed solution?

A job that reads one agent's traces, finds recurring patterns, proposes memory changes, checks they don't make the agent worse, and opens them as a PR for a person to approve.

## Technical approach

- `src/code-factory/learning-loop.ts` exports `runLearningLoop(agent, deps)`. It follows the six steps in the [plan](../../plans/CODE-FACTORY/OVERVIEW.md#learning-loop):
  1. **Collect** the agent's traces since its memory files' versions last changed.
  2. **Find patterns** by rules: review comments that recur in at least 3 work items, reverted or closed commits, analysers averaging over 2 review rounds, and lessons loaded in runs whose commits were rejected.
  3. **Propose** with the model: a new lesson, a skill edit, a server memory entry or a worked example, each citing its trace ids. The output is validated with zod, and its cited ids must exist.
  4. **Check:** rerun the agent on the fixture work items with the proposed memory. Drop any proposal that makes a fixture fail or need more review rounds.
  5. **Open a PR** on this repo, changing only `memory/` and bumping each changed file's `version`.
  6. **Measure:** compare review rounds and merge rate for the previous and current version, and propose a rollback when the current one is worse.
- `AgentConfig.models` gains a `learner` role, with 8,000 max tokens.
- `lessons.md` stays at 50 lessons or fewer. A proposal that would go over replaces the lesson with the fewest supporting traces.
- **The loop never writes `memory/` directly**, only through the PR.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] Fixture traces with one review comment recurring in 3 work items give a PR proposing one lesson that cites those traces
- [ ] A proposal that makes a fixture work item fail is dropped, and appears in the PR body as dropped
- [ ] A lesson loaded in runs whose commits were rejected is proposed for removal
- [ ] A worse merge rate after a version change proposes a rollback to the previous version
- [ ] The PR changes only files under `memory/`, each with its `version` bumped
- [ ] Typecheck, lint and tests pass
- [ ] The learning loop section of `plans/CODE-FACTORY/OVERVIEW.md` matches what was built
