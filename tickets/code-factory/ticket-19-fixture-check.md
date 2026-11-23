# Fixture check for the learning loop

Branch: `feature/code-factory-phase-3--fixture-check`, from `epic/code-factory-phase-3`. Phase 3, ticket 19. Depends on [process tool lister](../archive/code-factory/ticket-18-process-tool-lister.md). PIPELINE ticket 06 depends on it.

## What is the problem we are trying to solve?

`runLearningLoop` drops any proposal that makes a fixture work item fail or need more review rounds, through an injected `FixtureCheck`. Only tests supply one, as a stub. Without a real check, the learning loop can't run, or would open lesson PRs nobody checked.

## Who is impacted?

The code factory's agents and the maintainers reviewing lesson PRs.

## What is the proposed solution?

A `FixtureCheck` that reruns the agent on a fixed set of fixture work items, each in a fresh fixture repo with the proposed memory loaded, and reports whether each passed and how many review rounds it took.

## Technical approach

- `src/code-factory/fixture-check.ts`, exported from `index.ts`: `createFixtureCheck(cases, deps)` returns a `FixtureCheck`.
  - `cases`: `{ fixture, report, repo: { mcp, config, api? } }[]`, one per specialist to start, from `fixtures/reports/` and the `createRepoFixture` inputs already used by the end-to-end tests. Kept in `src/code-factory/fixture-cases.ts`.
  - For each case: build the repo, run `runCodeFactory` with the given `MemoryStore`, a memory GitHub client that opens no PR, and the real models from `deps`. `passed` is a committed outcome; `reviewRounds` comes from it.
  - Only the cases whose specialist matches the agent run, plus every case for `tester` and `reviewer`, which take part in all of them.
- Cost: each case is one work item, within a per-check budget, `maxCostUsd` 2 by default. A check that runs out of budget fails, so the proposal is dropped rather than kept unchecked.
- `createRepoFixture` moves from `test/fixtures.ts` to `src/code-factory/repo-fixture.ts`, since production code now uses it. Tests keep importing it.

## Definition of done

- [ ] Tests written first (TDD) with the fake model: a memory that makes the fake reviewer request changes raises `reviewRounds`; the current memory passes every case
- [ ] Only the agent's own cases run for a specialist
- [ ] A spent check budget fails the check and the learning loop drops the proposal
- [ ] No test calls OpenRouter or GitHub
- [ ] Typecheck, lint and the relevant tests pass
- [ ] Code factory plan updated: the learning loop's check step names `createFixtureCheck`
