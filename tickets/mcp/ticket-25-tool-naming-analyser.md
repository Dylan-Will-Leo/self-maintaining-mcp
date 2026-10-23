# `tool-naming` analyser

Branch: `feature/adapt-phase-3--tool-naming-analyser`, from `epic/adapt-phase-3`. Phase 3, ticket 25 of 33. Depends on [model step](ticket-23-model-step.md).

## What is the problem we are trying to solve?

An agent picks a tool by its name and description. A tool named `data`, or a description that only repeats the name, makes the agent guess. Judging whether a name misleads, and what a better one is, needs a model.

## Who is impacted?

Agents choosing between tools, and maintainers who don't see why the wrong tool gets called.

## What is the proposed solution?

Flag tools with vague or misleading names or descriptions, and suggest a clearer name or description. The model does all the judging: there are no rules.

## Technical approach

- `src/mcp/analysers/tool-naming.ts` exports `createToolNamingAnalyser()`. Category `optimisation`.
- Model only. `analyse` returns no findings. The prompt is built with `modelStepPrompt(task, dataKeys, { ruleFindings: false })`, so it never mentions rules.
- Model step:
  - Gets every tool's name, description and input schema.
  - Flags names or descriptions that are vague, inconsistent with the other tools, or misleading, with a suggested name or description.
  - `targets()` is the tools in `tools/list`.
- Fixtures:
  - `tool-naming-valid.json` suggests renaming `data` to `get_order`.
  - `tool-naming-malformed.json` names a tool that isn't in `tools/list`.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `mcp/poorly-labelled` with the valid fixture gives exactly one finding, a model finding for `data`
- [ ] `mcp/healthy` makes one model call, and with an empty model response gives no findings
- [ ] The malformed fixture gives no findings, and the model step fails
- [ ] The model step's prompt has no rule findings block and never mentions rules
- [ ] Typecheck, lint and tests pass
- [ ] `tool-naming` row in `plans/MCP/OVERVIEW.md` says `LLM` and what the model gets

## Out of scope

- Missing `required` fields: the `tool-schema` row hands this judgement here, but no fixture shows one yet. Add it together with a fixture.
- Parameter names: `tool-schema` already flags parameters with no description.
