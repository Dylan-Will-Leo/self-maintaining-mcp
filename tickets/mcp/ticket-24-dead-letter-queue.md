# Dead letter queue for model output

Branch: `feature/adapt-phase-3--dead-letter-queue`, from `feature/adapt-phase-3--model-step`. Phase 3, ticket 24 of 33. Depends on [model step](../archive/mcp/ticket-23-model-step.md). Stacked on it because both change `run-adapt.ts`.

## What is the problem we are trying to solve?

When a model step fails, its output only shows up as a line in `skipped`. Nobody can see what the model returned, retry the step, or count how often each analyser's prompt fails.

## Who is impacted?

Maintainers who need every model step to have run, and the improvement loop, which needs the failures to fix the prompts.

## What is the proposed solution?

Send every failed model step to a dead letter queue, with enough to inspect and rerun it. The rule findings stay in the report.

## Technical approach

- `src/mcp/dead-letter.ts`:
  - `DeadLetterSchema`: `{ id, analyser, server, window, generatedAt, reason, attempts, output? }`.
  - `id` hashes analyser, server, window and `generatedAt`.
  - `reason` is the zod or reference error, or the model call error after retries.
  - `output` is the raw model output: at most 4,000 characters, with secret-shaped values redacted.
- `DeadLetterSink`, like `UsageSink`: `createJsonlDeadLetterSink(path)` and `createMemoryDeadLetterSink()`. `RunAdaptDeps` gains `deadLetters: DeadLetterSink`.
- What goes to the queue:
  - output still invalid after the repair call;
  - a model call that throws: timeout, network or OpenRouter error after `maxRetries`.
- The analyser's rule findings always stay in the report.
- `AdaptReport` gains `deadLetters: { analyser, id, reason }[]`. A failed model step no longer goes to `skipped`. `skipped` stays for analysers that don't apply or whose rules throw.
- `renderReport` adds a `## Dead letters` section, so a reader knows the report is missing that analyser's model findings.
- The prompt isn't stored, since it holds logs and source. A rerun rebuilds it from `analyser`, `server` and `window`.
- Move `redact` and `KEY_SHAPES` from `secret-exposure.ts` to `src/mcp/redact.ts`, so both use one rule.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] Invalid output after the repair call writes one dead letter, lists it in `deadLetters`, and keeps the rule findings
- [ ] A model call that throws writes a dead letter with no `output`
- [ ] A secret-shaped value in model output is redacted in the dead letter, and output over 4,000 characters is truncated
- [ ] A valid run writes no dead letter
- [ ] `renderReport` shows the `## Dead letters` section only when there are any
- [ ] Typecheck, lint and tests pass
- [ ] Dead letter added to the glossary in `plans/OVERVIEW.md`, and `AdaptReport`, `RunAdaptDeps` and the design section updated in `plans/MCP/OVERVIEW.md`

## Out of scope

- Replaying dead letters: needs a CLI entry point, later ticket. The improvement loop reads the queue file until then.
