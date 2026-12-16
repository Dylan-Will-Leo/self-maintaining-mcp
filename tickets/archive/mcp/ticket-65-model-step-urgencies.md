# Check model urgencies in the MCP model step

Branch: `fix/mcp-model-step-urgencies`, from `epic/api-phase-2`, into `main`. Phase 5, ticket 65. Follows [API ticket 29](../../archive/api/ticket-29-coverage-model-steps.md).

## What is the problem we are trying to solve?

Each analyser prompt lists the urgencies the model may use, and `buildAnalyserPrompt` keeps that list as `AnalyserPrompt.urgencies`. The API spec model step (`src/api/model-step.ts`) rejects a model finding whose urgency isn't in the list. The MCP model step (`src/mcp/model-step.ts`) doesn't check it, so a model that ignores its prompt can report a `tool-naming` finding as `critical`, and the report ranks it first.

The two areas run the same shared model step loop but validate model output differently.

## Who is impacted?

Maintainers reading the adapt report, and the code factory, which picks work by urgency.

## What is the proposed solution?

Decision to confirm first: the MCP model step rejects an urgency its prompt doesn't list, as the API one does. An invalid urgency becomes invalid output: one repair call, then a `model` dead letter, and the rule findings stay. If we keep MCP as it is instead, record why in the MCP plan and drop this ticket.

## Technical approach

- `check` in `src/mcp/model-step.ts` takes `step.prompt.urgencies` and returns `urgency <u> is not one of the allowed urgencies` after the target and `source` checks, with the same wording as `src/api/model-step.ts`.
- Consider moving the urgency check into `src/shared/` so both areas share one check.
- Every `fixtures/llm/<analyser>-valid.json` for MCP already uses an urgency its prompt lists, so no fixture changes.
- As built, `unlistedUrgency(findings, urgencies)` in `src/shared/model-step.ts` is the one check; both model steps call it. The decision was confirmed by a person on 2026-12-16.
- Risk: a security analyser's server override can raise its rule urgencies in `adapt.yaml`, but the prompt's list doesn't change. Model findings then stay at the prompt's urgencies. That's the intended split, but say so in the plan.

## Definition of done

- [x] Decision confirmed by a person
- [x] Tests written first (TDD): a model finding with an unlisted urgency is a `model` dead letter and the rule findings stay
- [x] Every MCP `*-valid.json` LLM fixture still yields its model finding
- [x] Typecheck, lint and the relevant tests pass
- [x] MCP plan `### Analyser` invalid output rule updated, and the note in API `## Shared with MCP` removed
