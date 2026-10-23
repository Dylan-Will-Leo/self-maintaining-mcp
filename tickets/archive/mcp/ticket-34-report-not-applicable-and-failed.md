# Report not applicable and failed analysers apart

Branch: `feature/adapt-phase-3--report-not-applicable-and-failed`, from `epic/adapt-phase-3`. Phase 3, ticket 34. Depends on ticket 24.

## What is the problem we are trying to solve?

The adapt report lists analysers that gave no findings in two sections, and neither says clearly what went wrong:

- `## Skipped` mixes analysers that don't apply, which is normal, with analysers whose rules threw or returned an invalid finding, which is a bug. A broken analyser looks like routine noise.
- A skipped reason doesn't say it was the rules that failed. For a hybrid analyser the reader has to work that out from the section.
- The `## Dead letters` note says "Rule findings from those analysers are still listed above". When the same analyser's rules failed too, there are none.

The reader should see at a glance which analysers didn't apply, and for each failure whether the rules or the model failed and which findings are missing.

## How to reproduce?

1. Run `runAdapt` with a hybrid analyser whose `analyse` throws and whose model step returns malformed output (fake model, `-malformed` fixture).
2. Render the report with `renderReport`.
3. Expected: one failures list showing a `rules` failure and a `model` failure for that analyser. Actual: one entry under `## Skipped` with no method, one under `## Dead letters`, and a note that claims its rule findings are listed.

## Who is impacted?

MCP server maintainers reading the adapt report, and `PIPELINE` and the phase 4 improvement loop, which read `AdaptReport`.

## Why it's important or urgent?

Phase 3 adds a model step to most analysers, so a run can now fail in two places per analyser. The report has to say which one failed before phase 3 acceptance (ticket 33) commits the demo report as a snapshot.

## What is the proposed solution?

The report gets two sections in place of `## Skipped` and `## Dead letters`:

- `## Not applicable`: analysers whose `appliesTo` returned false. Informational.
- `## Failed`: one list, each entry tagged with the method that failed and what is missing:
  - `` `tool-confusion` · rules: <reason>. Rule findings are missing. ``
  - `` `tool-confusion` · model: <reason>. Model findings are missing. Dead letter `ab12…`. ``

Dead letters are still written to `deps.deadLetters` as they are now.

## Technical approach

- `AdaptReport` (`src/mcp/adapt-report.ts`): replace `skipped` with:
  - `notApplicable: { analyser: AnalyserName }[]`
  - `failed: { analyser: AnalyserName; method: FindingMethod; reason: string; deadLetter?: string }[]`. `deadLetter` is the dead letter id, set only for `method: 'model'`.
  - Remove `deadLetters` from the report. `failed` carries the id, and the full record stays in the sink.
- `runAdapt` (`src/mcp/run-adapt.ts`): `appliesTo` false → `notApplicable`. Rules that throw or return an invalid finding → `failed` with `method: 'rules'`. A failed model step → `failed` with `method: 'model'` and the dead letter id. An analyser that throws outside the rules or model step, for example in `appliesTo`, → `method: 'rules'`, since it's deterministic analyser code.
- `failed` is sorted by analyser, then `rules` before `model`, so the report is deterministic.
- `renderReport` (`src/mcp/render-report.ts`): render the two sections above and drop `DEAD_LETTERS_NOTE`. Each entry says which findings are missing. Reasons stay HTML-escaped.
- Update the tests that build or assert `skipped` or `deadLetters`: `run-adapt.test.ts`, `render-report.test.ts`, `model-step.test.ts`, `analysers/secret-exposure.test.ts`, `analysers/transport-exposure.test.ts`.
- This is a breaking change to `AdaptReport`. Nothing outside `src/mcp/` reads it yet.

## Out of scope

- The `DeadLetter` record and sinks: unchanged.
- Retrying or replaying dead letters: phase 4.

## Definition of done

- [x] Tests written first (TDD) and passing for new or changed behavior
- [x] An analyser that doesn't apply is listed under `## Not applicable` only
- [x] A rules failure and a model failure on the same analyser render as two `## Failed` entries, tagged `rules` and `model`, and neither claims findings that aren't there
- [x] A model failure's entry carries its dead letter id, and the dead letter is still written to `deps.deadLetters`
- [x] `healthy` fails nothing and renders no `## Failed` section. `## Not applicable` still lists `expired-permissions` and `secret-exposure`, which don't apply to it
- [x] Typecheck, lint and tests pass
- [x] `plans/MCP/OVERVIEW.md` updated: orchestrator rules, the `AdaptReport` type, the `runAdapt` errors row and the `renderReport` description
