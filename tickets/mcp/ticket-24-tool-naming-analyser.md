# `tool-naming` analyser

Branch: `feature/adapt-phase-3--tool-naming-analyser`, from `epic/adapt-phase-3`. Phase 3, ticket 24 of 32. Depends on [model in `runAdapt`](ticket-23-model-in-run-adapt.md).

## What is the problem we are trying to solve?

An agent picks a tool by its name and description. A tool named `data`, or a description that only repeats the name, makes the agent guess. No rule can say what a better name is.

## Who is impacted?

Agents choosing between tools, and maintainers who don't see why the wrong tool gets called.

## What is the proposed solution?

Flag tools with vague names or descriptions, and suggest a clearer name or description for each.

## Technical approach

- `src/mcp/analysers/tool-naming.ts` exports `createToolNamingAnalyser(thresholds?)`. Category `optimisation`.
- Candidate rules:
  - The name isn't snake_case `<verb>_<noun>`, with a verb from `get`, `list`, `search`, `find`, `fetch`, `create`, `update`, `delete`, `export`, `cancel`, `send`, `run`.
  - The description is under `minDescriptionWords`, default `4`, or only repeats the name's words.
- The model gets each candidate's name, description and input schema. It returns `{ tools: { tool, problem, suggestedName?, suggestedDescription? }[] }`.
- One finding per tool the model returns:

  | Field | Value |
  |---|---|
  | `target` | `{ kind: 'tool', name }` |
  | `urgency` | `low` |
  | `confidence` | `0.6` |
  | `evidence` | `tools`, ref `<tool>`: the rule that matched, and the model's `problem` |
  | `suggestion` | Rename to `suggestedName`, or replace the description with `suggestedDescription` |

- A candidate the model leaves out gives no finding.
- Fixtures: `fixtures/llm/tool-naming-valid.json` names `data`, and `tool-naming-malformed.json` returns a tool that wasn't a candidate.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `mcp/poorly-labelled` gives exactly one finding, for `data`
- [ ] `mcp/healthy` gives no candidates and makes no model call
- [ ] The malformed fixture throws, and `runAdapt` lists `tool-naming` in `skipped`
- [ ] Each candidate rule is covered alone (`it.each`)
- [ ] Typecheck, lint and tests pass
- [ ] `tool-naming` row in `plans/MCP/OVERVIEW.md` names the candidate rules

## Out of scope

- Missing `required` fields: the `tool-schema` row hands this judgement here, but no fixture shows one yet. Add it together with a fixture.
- Parameter names: `tool-schema` already flags parameters with no description.
