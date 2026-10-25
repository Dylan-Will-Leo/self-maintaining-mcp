# Skipped analysers and one dead letter queue for every failure

Branch: `feature/adapt-phase-3--report-not-applicable-and-failed`, from `epic/adapt-phase-3`. Phase 3, ticket 34. Depends on ticket 24.

## What is the problem we are trying to solve?

The adapt report lists analysers that gave no findings in two sections, and neither says clearly what went wrong:

- `## Skipped` mixes analysers that don't apply, which is normal, with analysers whose rules threw or returned an invalid finding, which is a bug. A broken analyser looks like routine noise.
- Only failed model steps become dead letters. A rules failure leaves no record to inspect or rerun.
- The `## Dead letters` note says "Rule findings from those analysers are still listed above". When the same analyser's rules failed too, there are none.

The reader should see at a glance which analysers weren't meant to run, and, in one place, every failure: whether the rules, the model or both failed, and which findings are missing.

## How to reproduce?

1. Run `runAdapt` with a hybrid analyser whose `analyse` throws and whose model step returns malformed output (fake model, `-malformed` fixture).
2. Render the report with `renderReport`.
3. Expected: the analyser twice under `## Dead letters`, once as `rules` and once as `model`. Actual: one entry under `## Skipped` with no method, one under `## Dead letters`, and a note that claims its rule findings are listed.

## Who is impacted?

MCP server maintainers reading the adapt report, and `PIPELINE` and the phase 4 improvement loop, which read `AdaptReport` and the dead letter queue.

## Why it's important or urgent?

Phase 3 adds a model step to most analysers, so a run can now fail in two places per analyser. The report has to say which one failed before phase 3 acceptance (ticket 33) commits the demo report as a snapshot.

## What is the proposed solution?

- `## Skipped` lists only analysers that weren't meant to run, with the reason: `does not apply`.
- `## Dead letters` is the one list of failures, whether the rules, the model or both failed. Each entry is tagged with its method, carries its dead letter id, and says which findings are missing:
  - `` `tool-confusion` · rules · `fedc…`: rule findings are missing. Reason: <reason> ``
  - `` `tool-confusion` · model · `0123…`: model findings are missing. Reason: <reason> ``
- Every failure is written to `deps.deadLetters`, rules failures included.

## Technical approach

- `DeadLetter` (`src/mcp/dead-letter.ts`) becomes a union on `method`:
  - `rules`: `id`, `analyser`, `server`, `window`, `generatedAt`, `reason`.
  - `model`: the same, plus `attempts` and the redacted `output?`.
  - `id` hashes the method too, so one analyser's rules and model dead letters differ.
- `AdaptReport` (`src/mcp/adapt-report.ts`):
  - `skipped: { analyser, reason }[]` holds only analysers whose `appliesTo` returned false.
  - `deadLetters: { analyser, method, id, reason }[]` holds every failure.
- `runAdapt` (`src/mcp/run-adapt.ts`):
  - `appliesTo` false → `skipped`.
  - Rules that throw or return an invalid finding → a `rules` dead letter. So does `appliesTo` throwing, since it's deterministic analyser code.
  - A failed model step → a `model` dead letter.
  - Dead letters are sorted by analyser, then `rules` before `model`, written to the sink in that order, and listed in the report in the same order.
- `renderReport` (`src/mcp/render-report.ts`) renders `## Skipped` and one `## Dead letters` section, and drops `DEAD_LETTERS_NOTE`. Reasons stay HTML-escaped.
- This is a breaking change to `AdaptReport` and `DeadLetter`. Nothing outside `src/mcp/` reads them yet.

## Out of scope

- Retrying or replaying dead letters: phase 4.

## Definition of done

- [x] Tests written first (TDD) and passing for new or changed behavior
- [x] An analyser that doesn't apply is listed under `## Skipped` only, with its reason
- [x] A rules failure writes a `rules` dead letter with no attempts or output, and the model step still runs
- [x] A rules failure and a model failure on the same analyser give two dead letters with different ids, tagged `rules` and `model`, and neither entry claims findings that aren't there
- [x] Dead letters are listed in the report in the order they are written to `deps.deadLetters`
- [x] `healthy` writes no dead letter and renders no `## Dead letters` section. `## Skipped` still lists `expired-permissions` and `secret-exposure`, which don't apply to it
- [x] Typecheck, lint and tests pass
- [x] `plans/MCP/OVERVIEW.md` updated: orchestrator rules, the `AdaptReport` and `DeadLetter` types, the `runAdapt` errors and side effects rows, and the `renderReport` description. The dead letter glossary entry in `plans/OVERVIEW.md` covers rules failures
