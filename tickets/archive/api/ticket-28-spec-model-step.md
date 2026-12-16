# Model step for the spec agent, starting with `renamed-operations`

Branch: `feature/api-phase-2--spec-model-step`, from `epic/api-phase-2`. Phase 2, ticket 28. Depends on [spec settings](ticket-27-spec-settings.md).

## What is the problem we are trying to solve?

`runSpecAgent` takes no model and returns `deadLetters: []`. Phase 2 analysers need a model step, and `renamed-operations` pairs a removed and an added operation by method and path shape alone, so it can pair two different operations or word the suggestion badly.

## Who is impacted?

Every phase 2 model step, and maintainers who get a rename finding that isn't a rename.

## What is the proposed solution?

The spec agent runs hybrid analysers like the adapt agent: rules and a model step as separate processes, model output validated with one repair call, failures dead-lettered, rule findings kept. `renamed-operations` is the first: its model step confirms each rule pairing and words the suggestion.

## Technical approach

- `SpecAnalyser` gains `modelStep?`, with the same shape as MCP's `ModelStep` over `SpecContext`, `SpecDelta` and `ObservationSignals` once ticket 30 lands. Prompts in `src/api/prompts/<analyser>.ts`, built with the shared prompt builder, moved from `src/mcp/prompts/shared.ts` to `src/shared/` if needed.
- `runSpecAgent` deps gain `model: BaseChatModel` and `deadLetters: DeadLetterSink`. It calls `requestModelFindings` from `src/shared/`, checks targets against the operations in `before` and `after`, and fills `deadLetters` as `runAdapt` does.
- `renamed-operations` model step: input is each rule pairing with both operations' summaries, parameters and response fields. The model may only report pairs the rules found; a pair it doesn't confirm stays as the rule finding. Model findings carry `method: 'model'`.
- Fixtures: `llm/renamed-operations-valid.json`, `llm/renamed-operations-malformed.json`.
- PIPELINE's `spec` command builds the model from `config.models.analyser`. The command isn't built yet, so [PIPELINE ticket 04](../../pipeline/ticket-04-spec-command.md) carries it.

## Definition of done

- [x] Tests written first (TDD) with the fake model
- [x] `api/v2-renamed-operation` yields the rule finding and the model finding; `api/v1` makes no model call
- [x] Malformed output after one repair is a `model` dead letter, and the rule finding stays
- [x] A target the model invents is rejected as invalid output
- [x] Typecheck, lint and the relevant tests pass
- [x] API plan `runSpecAgent` contract updated with `model` and `deadLetters`
