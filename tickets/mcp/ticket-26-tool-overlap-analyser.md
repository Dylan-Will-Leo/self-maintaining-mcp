# `tool-overlap` analyser

Branch: `feature/adapt-phase-3--tool-overlap-analyser`, from `epic/adapt-phase-3`. Phase 3, ticket 26 of 33. Depends on [model step](../archive/mcp/ticket-23-model-step.md).

## What is the problem we are trying to solve?

Two tools that do the same thing split the agent's choice, waste context and drift apart over time. `list_orders` and `fetch_orders` in `mcp/poorly-labelled` take the same arguments and return the same data.

## Who is impacted?

Agents choosing between tools, and maintainers keeping both up to date.

## What is the proposed solution?

Flag pairs of tools an agent can't tell apart, by rules and by the model, and suggest which one to keep.

## Technical approach

- `src/mcp/analysers/tool-overlap.ts` exports `createToolOverlapAnalyser(thresholds?)`. Category `optimisation`.
- Rules, one finding per pair:
  - Both tools have the same `readOnlyHint` and `destructiveHint`.
  - The Jaccard similarity of their input property names is at least `minSchemaOverlap`, default `0.6`.
  - The target is the later tool in `tools/list`.
  - `urgency` `medium`, `confidence` `0.8`, evidence `tools`, ref `<a>, <b>`: `same annotations, 3 of 3 input properties shared`.
- In `mcp/healthy`, `get_order` and `delete_order` share all their input properties but differ in annotations. The only pair with matching annotations, `get_order` and `list_orders`, shares none. So the rules stay silent.
- Model step:
  - Gets every tool definition and the rule findings.
  - Flags tools whose descriptions overlap even when their schemas differ, and says which tool to keep.
  - `targets()` is the tools in `tools/list`.
- Fixtures:
  - `tool-overlap-valid.json` says to merge `fetch_orders` into `list_orders`.
  - `tool-overlap-malformed.json` has no `suggestion`.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `mcp/poorly-labelled` gives a rule finding and a model finding on `fetch_orders`
- [ ] `mcp/healthy` gives no rule findings, and with an empty model response no findings at all
- [ ] Custom thresholds are respected (`it.each`)
- [ ] The malformed fixture keeps the rule finding, and the model step fails
- [ ] Typecheck, lint and tests pass
- [ ] `tool-overlap` row in `plans/MCP/OVERVIEW.md` says `Rules + LLM` and names the rule
