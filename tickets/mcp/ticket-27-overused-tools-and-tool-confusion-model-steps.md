# Model steps for `overused-tools` and `tool-confusion`

Branch: `feature/adapt-phase-3--overused-tools-and-tool-confusion-model-steps`, from `epic/adapt-phase-3`. Phase 3, ticket 27 of 33. Depends on [model step](../archive/mcp/ticket-23-model-step.md).

## What is the problem we are trying to solve?

`overused-tools` and `tool-confusion` find problems with rules, but their suggestions are generic: "Clarify the get_order parameter names and descriptions agents get wrong". Saying which parameter, and how to fix it, needs the tool's schema read in context.

## Who is impacted?

Maintainers acting on these findings, and `PIPELINE`, which turns suggestions into changes.

## What is the proposed solution?

Add a model step to both analysers. Their rule findings stay exactly as in phase 2. The model adds its own findings, specific to each tool.

## Technical approach

- Each analyser gets a `modelStep`. Its rules are unchanged.
- The model gets the tool definitions, the analyser's signals and its rule findings:
  - `overused-tools`: per-tool call share and repeat rate. It says what to cache, batch or paginate.
  - `tool-confusion`: per-tool `tool_error` counts, retries and replacement tools. It says which parameter or description misleads agents.
- `targets()` is the tools with calls in the window.
- Fixtures: `overused-tools-valid.json`, `overused-tools-malformed.json`, `tool-confusion-valid.json` and `tool-confusion-malformed.json`.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `logs/overused-tool` and `logs/confused-agent` give their phase 2 rule findings unchanged, plus the fixture's model finding
- [ ] `logs/healthy` gives no findings with an empty model response
- [ ] The malformed fixtures keep the rule findings, and the model step fails
- [ ] Typecheck, lint and tests pass
- [ ] `overused-tools` and `tool-confusion` rows in `plans/MCP/OVERVIEW.md` describe the model step
