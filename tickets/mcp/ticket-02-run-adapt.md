# Adapt orchestrator: `runAdapt`

Branch: `feature/adapt-phase-1--run-adapt`, from `epic/adapt-phase-1`. Phase 1, ticket 2 of 10. Depends on [adapt signals](../archive/mcp/ticket-01-adapt-signals.md).

## What is the problem we are trying to solve?

There is no orchestrator. Nothing runs analysers, isolates their failures, keeps server source away from non-security analysers, or merges findings into one adapt report. Every analyser ticket needs the `Analyser` interface and a way to run it.

## Who is impacted?

- Everyone building analysers.
- `PIPELINE`, which consumes the adapt report.

## What is the proposed solution?

Build `runAdapt` as specified in [MCP contracts](../../plans/MCP/OVERVIEW.md#runadapt). It takes an adapt context and a list of analysers, and returns one sorted adapt report. A failing analyser is reported in `skipped` and never fails the run.

## Technical approach

- New files in `src/mcp/`, each re-exported from `index.ts`:

  | File | Exports |
  |---|---|
  | `adapt-context.ts` | `AdaptContext` (as in the plan) |
  | `analyser.ts` | `Analyser`, `AnalyserDeps = { clock: Clock }` |
  | `adapt-report.ts` | `AdaptReportSchema`, `AdaptReport` |
  | `finding-id.ts` | `findingId(analyser, target)`: the first 16 hex characters of the SHA-256 of `analyser:kind:name` |
  | `run-adapt.ts` | `runAdapt(ctx, deps: { analysers: readonly Analyser[]; clock: Clock })` |

- `runAdapt` steps:
  1. Throw `InvalidAdaptInput` if `window.from` isn't before `window.to`.
  2. Drop events outside the window, then call `computeSignals` once.
  3. For each analyser, if `appliesTo(ctx)` is false, add it to `skipped` with reason `does not apply`.
  4. Pass `source` only to analysers with `category: 'security'`. The rest get the context without `source`.
  5. Run the analysers in parallel with `Promise.allSettled`. If an analyser rejects, add it to `skipped` with the error message.
  6. Parse each finding with `FindingSchema`, and check that its `analyser` and `category` match the analyser that returned it. One bad finding drops that analyser's findings and adds it to `skipped`.
  7. Merge findings with the same `id`: keep the higher urgency and the higher confidence, and take the union of the evidence.
  8. Fill `related` with the ids of other findings on the same `target.kind` and `target.name`.
  9. Sort by urgency (`critical` first), then confidence descending, then `id`.
  10. Set `generatedAt` from `clock()` and `server` from `ctx.config.name`.
- Rule for analysers: **one finding per analyser per target.** Several problems on one target become several evidence lines in one finding.
- `model` is dropped from `runAdapt` deps until phase 3, because no phase 1 analyser calls one. The plan contract is updated to match.
- Test helper in `test/fixtures.ts`: `loadAdaptContextFixture({ mcp, config, logs, withSource? })` builds an `AdaptContext`. It lists tools from the MCP fixture and sets the window from the `FIXTURE_WINDOW` constant (`2026-09-01T00:00:00Z` to `2026-09-30T23:59:59Z`).
- Tests use small fake analysers written inside the test, so this ticket doesn't wait for any real analyser.

## Definition of done

- [ ] Tests written first (TDD) and passing for each of steps 1 to 10, with fake analysers and `loadAdaptContextFixture({ mcp: 'healthy', config: 'healthy', logs: 'healthy' })`
- [ ] No analysers gives a valid report with no findings and nothing skipped
- [ ] A rejecting analyser, an analyser returning an invalid finding and an analyser returning a finding under another analyser's name each land in `skipped`. The other analysers' findings stay in the report
- [ ] A non-security analyser receives no `source`. A security analyser receives it
- [ ] The report parses with `AdaptReportSchema`
- [ ] Typecheck, lint and tests pass
- [ ] Plan updated: the `runAdapt` contract without `model`, the `Analyser` deps, and step 7 linking the phase 1 tickets

## Out of scope

- A CLI or HTTP entry point — `runAdapt` is a library call in phase 1.
- Choosing which analysers run by default — see [phase 1 acceptance](ticket-10-phase-1-acceptance.md).
