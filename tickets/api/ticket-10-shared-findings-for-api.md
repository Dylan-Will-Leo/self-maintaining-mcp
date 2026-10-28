# Shared findings for API

Branch: `feature/api-phase-1--shared-findings`, from `epic/api-phase-1`. Phase 1, ticket 10 of 24. Depends on [CODE-FACTORY shared code](../code-factory/ticket-01-shared-code.md) reaching `main`: create `epic/api-phase-1` from `main` after `epic/code-factory-phase-0` is merged.

## What is the problem we are trying to solve?

CODE-FACTORY ticket 01 moved the finding types, `findingId`, canonical JSON, `Clock` and the model step to `src/shared/`. But the shared finding only knows what `MCP` reports: category `optimisation` or `security`, targets that are tools, grants, config, middleware or servers, and evidence from logs, tools, config, permissions or source. An API finding is about an operation, comes from a spec, probe, traffic or changelog, and is `compatibility` or `coverage`. Merge, dedupe and rank still live inside `runAdapt`, so `runSpecAgent` would have to copy them.

## Who is impacted?

- Everyone building the spec agent.
- `CODE-FACTORY`, which reads findings from both reports.

## What is the proposed solution?

Widen the shared finding to cover API findings, and move merge, dedupe and rank into `src/shared/` so both orchestrators use the same code.

## Technical approach

- `src/shared/finding.ts`:
  - `FindingCategory` gains `compatibility` and `coverage`.
  - `target.kind` gains `operation`.
  - `Evidence.source` gains `spec`, `probe`, `traffic` and `changelog`.
- `src/shared/merge-findings.ts` exports `mergeFindings(findings)`: merge by id, keeping the highest urgency and confidence and the union of evidence. It then sets `related` and sorts by urgency, confidence and id. This is `merge`, `mergePair`, `withRelated` and `byPriority` lifted out of `src/mcp/run-adapt.ts` unchanged.
- `runAdapt` calls `mergeFindings`. `MCP` `Analyser.category` narrows to `optimisation | security`, so an `MCP` analyser can't claim an API category.
- `src/api/clock.ts` and `src/api/timestamp.ts` are deleted. `API` imports `Clock` and `TimestampSchema` from `src/shared/index.ts`.
- `src/api/finding.ts` mirrors `src/mcp/finding.ts`: `ApiAnalyserNameSchema` lists the nine phase 1 and 2 compatibility analysers and the three coverage analysers from the plan. `FindingSchema` and `RuleFindingSchema` are built with `findingSchema(ApiAnalyserNameSchema)`.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `mergeFindings` tests live in `src/shared/`. `runAdapt` tests pass unchanged
- [ ] An API finding with target `operation` and evidence `spec` parses with the API `FindingSchema`, and one naming an `MCP` analyser doesn't
- [ ] Every adapt report fixture and the `run-adapt` e2e snapshot are unchanged
- [ ] Typecheck, lint and tests pass
- [ ] `plans/API/OVERVIEW.md` "Shared with MCP" and its open question updated to what exists
