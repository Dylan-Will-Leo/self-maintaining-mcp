# `tool-overlap` analyser

Branch: `feature/adapt-phase-3--tool-overlap-analyser`, from `epic/adapt-phase-3`. Phase 3, ticket 26 of 33. Depends on [model step](ticket-23-model-step.md).

## What is the problem we are trying to solve?

Two tools that do the same thing split the agent's choice, waste context and drift apart over time. `list_orders` and `fetch_orders` in `mcp/poorly-labelled` take the same arguments and return the same data.

## Who is impacted?

Agents choosing between tools, and maintainers keeping both up to date.

## What is the proposed solution?

Flag pairs of tools an agent can't tell apart, and suggest which one to keep. The model does all the judging: there are no rules.

## Technical approach

- `src/mcp/analysers/tool-overlap.ts` exports `createToolOverlapAnalyser()`. Category `optimisation`.
- Model only. `analyse` returns no findings. The prompt is built with `modelStepPrompt(task, dataKeys, { ruleFindings: false })`, so it never mentions rules.
- Model step:
  - Gets every tool definition: name, description, input schema and annotations.
  - Flags tools whose purpose overlaps, by description or by schema, and says which tool to keep.
  - The target is the tool to drop.
  - `targets()` is the tools in `tools/list`.
- Fixtures:
  - `tool-overlap-valid.json` says to merge `fetch_orders` into `list_orders`.
  - `tool-overlap-malformed.json` has no `suggestion`.

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] `mcp/poorly-labelled` with the valid fixture gives exactly one finding, a model finding on `fetch_orders`
- [x] `mcp/healthy` makes one model call, and with an empty model response gives no findings
- [x] The malformed fixture gives no findings, and the model step fails
- [x] The model step's prompt has no rule findings block and never mentions rules
- [x] Typecheck, lint and tests pass
- [x] `tool-overlap` row in `plans/MCP/OVERVIEW.md` says `LLM` and what the model gets
