# Model-worded suggestions for `overused-tools` and `tool-confusion`

Branch: `feature/adapt-phase-3--worded-suggestions`, from `epic/adapt-phase-3`. Phase 3, ticket 26 of 32. Depends on [model in `runAdapt`](ticket-23-model-in-run-adapt.md).

## What is the problem we are trying to solve?

`overused-tools` and `tool-confusion` find their problems with rules, but their suggestions are generic: "Clarify the get_order parameter names and descriptions agents get wrong". Saying which parameter, and how to fix it, needs the tool's schema read in context.

## Who is impacted?

Maintainers acting on these findings, and `PIPELINE`, which turns suggestions into changes.

## What is the proposed solution?

Keep the rule findings as they are, and have the model rewrite only their suggestions, specific to each tool.

## Technical approach

- `src/mcp/analysers/word-suggestions.ts` exports `wordSuggestions(analyser, findings, tools, model)`:
  - One model call for all of an analyser's findings, with each finding's evidence and its tool's definition.
  - Returns `{ suggestions: { findingId, suggestion }[] }`.
  - Every `findingId` must be one it sent. A suggestion has at most three sentences and 400 characters.
  - It replaces only `suggestion`. Target, urgency, confidence and evidence stay the rules' own.
- `overused-tools` and `tool-confusion` call it after their rules, only when they have findings.
- Invalid output throws, so the analyser lands in `skipped` as the plan says. The risk: a model outage hides these rule findings too. Revisit if it happens.
- Fixtures: `overused-tools-valid.json`, `overused-tools-malformed.json`, `tool-confusion-valid.json` and `tool-confusion-malformed.json`.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `logs/overused-tool` and `logs/confused-agent` give the same findings as in phase 2, with the fixture suggestions
- [ ] `logs/healthy` makes no model call for either analyser
- [ ] A suggestion for an unknown `findingId`, or over three sentences, throws (`it.each`)
- [ ] Typecheck, lint and tests pass
- [ ] The `overused-tools` and `tool-confusion` rows in `plans/MCP/OVERVIEW.md` say the model words the suggestion
