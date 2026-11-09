# `runSpecAgent`

Branch: `feature/api-phase-1--run-spec-agent`, from `epic/api-phase-1`. Phase 1, ticket 15 of 24. Depends on [shared findings](ticket-10-shared-findings-for-api.md) and [spec delta: schema changes](../archive/api/ticket-14-spec-delta-schemas.md).

## What is the problem we are trying to solve?

Nothing turns a spec delta into a spec report. Analysers need one place that loads the context once, computes the delta once, runs them in parallel, keeps one failing analyser from failing the run, and merges what they find.

## Who is impacted?

- Every phase 1 analyser, which plugs into it.
- `CODE-FACTORY`, which parses the spec report.

## What is the proposed solution?

Build the spec agent's orchestrator, `runSpecAgent`, with the `SpecAnalyser` interface and the `SpecReport` schema, mirroring `runAdapt`.

## Technical approach

- `src/api/spec-analyser.ts`: `SpecAnalyser` and `AnalyserDeps = { clock }`, as in the plan. Analysers return `RuleFinding[]`.
- `src/api/spec-report.ts`: `SpecReportSchema`, with `analyser` narrowed to `ApiAnalyserNameSchema`. It gains `deadLetters: []`, typed as in `AdaptReport`, so `CODE-FACTORY` reads both reports the same way. Phase 2 fills it.
- `src/api/run-spec-agent.ts` exports `runSpecAgent(ctx, deps)`:
  1. `checkBindings(ctx.bindings, ctx.before, ctx.tools)`. `InvalidBindings` rejects the run.
  2. `computeSpecDelta(ctx.before, ctx.after, bindings)`.
  3. An empty delta returns an empty report without running any analyser.
  4. Otherwise run every analyser in parallel.
     - An analyser that doesn't apply lands in `skipped` with `does not apply`.
     - One that throws, or returns a finding that fails `RuleFindingSchema` or names another analyser or category, lands in `skipped` with the reason.
  5. Findings get `method: 'rules'` and go through `mergeFindings`.
- `spec.before` and `spec.after` are the two specs' `info.version`. `generatedAt` comes from `deps.clock`.
- `SpecContext.observations` is carried but unread until phase 2.

## Definition of done

- [ ] Tests written first (TDD) and passing, with fake analysers
- [ ] `api/v1` against itself returns zero findings and calls no analyser
- [ ] A throwing analyser, an invalid finding, a wrong category and a wrong analyser name each land in `skipped` while the other analysers' findings stay
- [ ] Two analysers finding the same id are merged
- [ ] Bindings naming an unknown operation reject with `InvalidBindings`
- [ ] Typecheck, lint and tests pass
- [ ] Plan's `runSpecAgent` and `SpecReport` updated if the contract changed (`deadLetters`)
