# Model in `runAdapt`, fake model and LLM fixtures

Branch: `feature/adapt-phase-3--model-in-run-adapt`, from `feature/adapt-phase-3--model-factory`. Phase 3, ticket 23 of 32. Depends on [model factory](ticket-22-model-factory.md). Every phase 3 analyser depends on this ticket.

## What is the problem we are trying to solve?

Analysers get only a clock. A phase 3 analyser needs a model, tests need a fake one that replays demo responses, and `fixtures/llm/` doesn't exist yet.

## Who is impacted?

Everyone building a phase 3 analyser.

## What is the proposed solution?

Pass the model to every analyser through `runAdapt`, and give tests a fake model that replays one LLM fixture per analyser.

## Technical approach

- `AnalyserDeps` and `RunAdaptDeps` gain `model: BaseChatModel`. Required, so a missing model is a type error.
- Phase 1 and 2 tests pass `unusedModel()` from `test/fake-model.ts`, which throws if called.
- Rules for every analyser with a model step, written into the `Analyser` contract in the plan:
  - Rules find candidates first. **No candidates, no model call.**
  - At most one model call per analyser per run, with every candidate in it.
  - `model.withStructuredOutput(schema, { name: '<analyser>' })`, with a zod schema per analyser.
  - The model output is checked against the candidates. A tool, chain or pair the rules didn't send is invalid output.
  - Invalid output throws, so `runAdapt` records the analyser in `skipped`. It never fails the run.
- `src/mcp/prompts.ts` holds every `ChatPromptTemplate` of the area. Each analyser ticket adds its own template. Tool definitions, logs and source go in as data in delimited fields, never as instructions.
- `test/fake-model.ts`:
  - `createFakeModel(responses: Partial<Record<AnalyserName, unknown>>)` answers `withStructuredOutput` calls by the `name` option.
  - It records each call's messages, so tests can assert call counts and prompt contents.
  - Try `FakeListChatModel` from `@langchain/core/utils/testing` first. If it can't return structured output, subclass `BaseChatModel` and answer with a tool call carrying the response.
- `loadLlmFixture(analyser, 'valid' | 'malformed')` in `test/fixtures.ts` reads `fixtures/llm/<analyser>-<kind>.json`.
- `fixtures/README.md` gets one row for `llm/`, not one per analyser, so analyser branches don't conflict.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] An analyser that calls the model gets the model passed to `runAdapt`
- [ ] An analyser whose model output fails its schema lands in `skipped` with the zod error, and the other analysers' findings are kept
- [ ] `createFakeModel` routes by analyser name, records calls, and throws for an analyser with no response
- [ ] Phase 1 and 2 tests pass with `unusedModel()`, unchanged otherwise
- [ ] Typecheck, lint and tests pass
- [ ] `RunAdaptDeps`, `AnalyserDeps` and the model step rules updated in `plans/MCP/OVERVIEW.md`

## Out of scope

- Recording real OpenRouter responses as fixtures: the plan keeps hand-written demo responses until the analysers settle.
