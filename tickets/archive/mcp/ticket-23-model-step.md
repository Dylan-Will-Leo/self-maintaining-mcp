# Model step in `runAdapt`, fake model and LLM fixtures

Branch: `feature/adapt-phase-3--model-step`, from `feature/adapt-phase-3--model-factory`. Phase 3, ticket 23 of 33. Depends on [model factory](ticket-22-model-factory.md). Every phase 3 analyser depends on this ticket.

## What is the problem we are trying to solve?

Phase 3 analysers are hybrid: rules and a model each find problems. Nothing runs a model step yet. Rules and model must not be able to cancel each other out, and tests need a fake model that replays demo responses.

## Who is impacted?

Everyone building a phase 3 analyser.

## What is the proposed solution?

Every hybrid analyser runs two separate processes on every run: its rules and its model step. Each gives its own findings. They are used together, and neither can change or remove the other's.

## Technical approach

- `Analyser` gains an optional `modelStep`. `analyse` stays the rules process.

  ```ts
  type ModelStep = {
    input(ctx: AdaptContext, signals: Signals, ruleFindings: readonly Finding[]): Record<string, string>;
    targets(ctx: AdaptContext, signals: Signals): ReadonlySet<string>; // targets the model may name
  };
  ```

- `runAdapt` runs the model step itself, so no analyser can drop rule findings because its model failed:
  - **Always called** when the analyser applies, whatever the rules found. One call per analyser per run.
  - The prompt is the analyser's `ChatPromptTemplate` from `src/mcp/prompts.ts`. Tool definitions, logs, source and rule findings go in as delimited data, never as instructions.
  - The model sees the rule findings, so it adds to them instead of repeating them.
  - A model-only analyser builds its prompt with `modelStepPrompt(task, dataKeys, { ruleFindings: false })`, which leaves out the rule findings block and every mention of rules.
  - `model.withStructuredOutput(ModelFindingsSchema, { name: '<analyser>' })`. `ModelFindingsSchema` is one shape for every analyser: `{ findings: { target, urgency, title, evidence, suggestion }[] }`.
  - A target outside `targets()`, or a `source` ref to a file not in `ctx.source`, is invalid output.
  - Invalid output gets one repair call with the zod or reference error. If that fails too, it goes to `skipped` with the reason, and the rule findings are kept. [Dead letter queue](../../mcp/ticket-24-dead-letter-queue.md) replaces this with a dead letter.
- `Finding` gains `method: 'rules' | 'model'`:
  - `findingId` hashes analyser, method and target, so a rule finding and a model finding never merge.
  - On the same target they are linked through `related`.
  - The model gives no confidence. Model findings get `0.7`, so a rule finding ranks first at the same urgency.
- `AnalyserDeps` and `RunAdaptDeps` gain `model: BaseChatModel`, required. Phase 1 and 2 tests pass `unusedModel()`, which throws if called.
- `test/fake-model.ts`:
  - `createFakeModel(responses: Partial<Record<AnalyserName, unknown>>)` answers by the `name` option. An analyser with no response gets `{ findings: [] }`.
  - It records each call's messages, so tests can assert call counts and prompt contents.
  - Try `FakeListChatModel` from `@langchain/core/utils/testing` first. If it can't return structured output, subclass `BaseChatModel` and answer with a tool call carrying the response.
- `loadLlmFixture(analyser, 'valid' | 'malformed')` in `test/fixtures.ts` reads `fixtures/llm/<analyser>-<kind>.json`.
- `fixtures/README.md` gets one row for `llm/`, not one per analyser, so analyser branches don't conflict.

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] An analyser with a model step makes exactly one model call per run, even with no rule findings
- [x] Rule and model findings on one target stay two findings, linked through `related`
- [x] Invalid output gets one repair call, then lands in `skipped`, and the analyser's rule findings are still in the report
- [x] A target outside `targets()` counts as invalid output
- [x] Model findings get confidence `0.7`, and model output with a `confidence` field is invalid
- [x] Phase 1 and 2 tests pass with `unusedModel()`, unchanged otherwise
- [x] Typecheck, lint and tests pass
- [x] `Analyser`, `Finding`, `RunAdaptDeps` and the design section in `plans/MCP/OVERVIEW.md` updated

## Out of scope

- Recording real OpenRouter responses as fixtures: the plan keeps hand-written demo responses until the analysers settle.
- Per-server thresholds: the defaults are starting points, tuned per server later by the improvement loop.
