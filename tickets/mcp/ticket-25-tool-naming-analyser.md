# `tool-naming` analyser

Branch: `feature/adapt-phase-3--tool-naming-analyser`, from `epic/adapt-phase-3`. Phase 3, ticket 25 of 33. Depends on [model step](../archive/mcp/ticket-23-model-step.md).

## What is the problem we are trying to solve?

An agent picks a tool by its name and description. A tool named `data`, or a description that only repeats the name, makes the agent guess. Rules catch the obvious cases; judging whether a name misleads, and what a better one is, needs a model.

## Who is impacted?

Agents choosing between tools, and maintainers who don't see why the wrong tool gets called.

## What is the proposed solution?

Flag tools with vague names or descriptions, by rules and by the model, and suggest a clearer name or description.

## Technical approach

- `src/mcp/analysers/tool-naming.ts` exports `createToolNamingAnalyser(thresholds?)`. Category `optimisation`.
- Rules, one finding per tool:
  - The name isn't snake_case `<verb>_<noun>`, with a verb from `get`, `list`, `search`, `find`, `fetch`, `create`, `update`, `delete`, `export`, `cancel`, `send`, `run`.
  - The description is under `minDescriptionWords`, default `4`, or only repeats the name's words.
  - `urgency` `low`, `confidence` `0.9`, evidence `tools`, ref `<tool>`: the rule that matched.
- Model step:
  - Gets every tool's name, description and input schema, and the rule findings.
  - Flags names or descriptions that mislead, with a suggested name or description.
  - `targets()` is the tools in `tools/list`.
- Fixtures:
  - `tool-naming-valid.json` suggests renaming `data` to `get_order`.
  - `tool-naming-malformed.json` names a tool that isn't in `tools/list`.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `mcp/poorly-labelled` gives a rule finding and a model finding for `data`, linked through `related`
- [ ] `mcp/healthy` gives no rule findings, and with an empty model response no findings at all
- [ ] Each rule is covered alone (`it.each`)
- [ ] The malformed fixture keeps the rule finding, and the model step fails
- [ ] Typecheck, lint and tests pass
- [ ] `tool-naming` row in `plans/MCP/OVERVIEW.md` says `Rules + LLM` and names the rules

## Out of scope

- Missing `required` fields: the `tool-schema` row hands this judgement here, but no fixture shows one yet. Add it together with a fixture.
- Parameter names: `tool-schema` already flags parameters with no description.
