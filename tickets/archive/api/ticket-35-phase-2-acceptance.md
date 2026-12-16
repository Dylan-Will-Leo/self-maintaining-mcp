# API phase 2 acceptance

Branch: `feature/api-phase-2--acceptance`, from `epic/api-phase-2`. Phase 2, ticket 35, last. Depends on tickets 27 to 34.

## What is the problem we are trying to solve?

Each phase 2 analyser is tested on its own fixture. Nothing checks them together: that the clean baseline stays silent with every observation fed in, that a failed model step keeps its rule findings, and that the code factory routes and fixes the new findings.

## Who is impacted?

The epic PR into `main`, and the code factory's API specialists.

## What is the proposed solution?

One end-to-end test over all phase 2 fixtures, report fixtures for the new analysers, and the plan brought up to date.

## Technical approach

- `phase2SpecAnalysers(settings)` returns the phase 1 analysers plus `spec-drift`, `deprecation-headers`, `undocumented-operations` and `changelog-review`.
- `src/api/phase-2.e2e.test.ts`, with the fake model:
  - `api/v1` with its recorded responses and `gateway/healthy.jsonl` yields zero findings and makes no model call.
  - Each phase 2 fixture yields exactly its findings.
  - A malformed model response on each hybrid analyser is dead-lettered, and its rule findings stay.
- `npm run fixtures:reports` records `reports/api-v1-drifted.json` and `reports/api-v2-changelog-only.json`. The code factory's `api-compatibility` end-to-end test fixes the `spec-drift` finding on a repo fixture.
- Close the open questions this phase decided: central settings, `ResponseShape` unions. Both were already moved to the plan's design notes as decisions.
- `spec` and the code factory's rerun run `phase2SpecAnalysers`. Every spec report without a changelog now lists `changelog-review` as skipped, `does not apply`, and the terminal summary says `(1 analyser skipped)`.

## Definition of done

- [x] End-to-end test passes; no test calls OpenRouter
- [x] New report fixtures recorded and the code factory fixes the drift finding
- [x] Typecheck, lint, build and the relevant tests pass
- [x] API plan step 7 ticked: analysers tables, types and open questions match what was built
