# Code factory phase 3 acceptance

Branch: `feature/code-factory-phase-3--acceptance`, from `epic/code-factory-phase-3`. Phase 3, ticket 24, last. Depends on tickets 18 to 23.

## What is the problem we are trying to solve?

Each phase 3 piece is tested alone. Nothing checks that one learning loop run handles every proposal kind together, or that a full run on a fixture repo through the process tool lister matches a run through `fixtureToolLister`.

## Who is impacted?

The epic PR into `main`, and PIPELINE, which builds on these parts.

## What is the proposed solution?

Two end-to-end tests and the plan brought up to date.

## Technical approach

- `src/code-factory/phase-3.e2e.test.ts`:
  - `runCodeFactory` on `reports/loose-schema.json` with `createProcessToolLister` and `fixtures/mcp/stdio.ts` gives the same outcomes and cost as with `fixtureToolLister`.
  - `runLearningLoop` on fixture traces holding a lesson pattern, a promotable lesson, a server pattern and a merged comment-free commit opens one PR with one proposal of each kind, each checked by `createFixtureCheck`.
- Remove "Skill edits, server memory entries and worked examples come later" from the plan; list the proposal kinds instead.

## Definition of done

- [x] Both end-to-end tests pass with the fake model and fake GitHub
- [x] Typecheck, lint, build and the relevant tests pass
- [x] Code factory plan step 10 ticked: memory, learning loop and types match what was built
