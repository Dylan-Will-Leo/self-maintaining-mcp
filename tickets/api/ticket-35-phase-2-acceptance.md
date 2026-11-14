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
- Close the open questions this phase decided: central settings, `ResponseShape` unions.

## Definition of done

- [ ] End-to-end test passes; no test calls OpenRouter
- [ ] New report fixtures recorded and the code factory fixes the drift finding
- [ ] Typecheck, lint, build and the relevant tests pass
- [ ] API plan step 7 ticked: analysers tables, types and open questions match what was built
