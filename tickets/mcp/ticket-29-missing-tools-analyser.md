# `missing-tools` analyser

Branch: `feature/adapt-phase-3--missing-tools-analyser`, from `feature/adapt-phase-3--chaining-patterns-analyser`. Phase 3, ticket 29 of 33. Depends on [model step](../archive/mcp/ticket-23-model-step.md). Stacked on [`chaining-patterns`](ticket-28-chaining-patterns-analyser.md) because their plan rows are adjacent.

## What is the problem we are trying to solve?

Agents call tools that don't exist: `cancel_order` 10 times from two users in `logs/unknown-tool`. Each call fails with `unknown_tool`. It shows a task the server can't do, or a tool the agent can't find.

## Who is impacted?

Agents that can't finish the task, and maintainers who don't know what users ask for.

## What is the proposed solution?

Flag tools agents keep asking for, and suggest the tool to add, or the existing tool they meant.

## Technical approach

- `src/mcp/analysers/missing-tools.ts` exports `createMissingToolsAnalyser(thresholds?)`. Category `optimisation`.
- Rules, one finding per tool name with at least `minCalls` events with `errorCode: 'unknown_tool'`, default `5`:
  - Target `{ kind: 'tool', name: 'cancel_order' }`, `urgency` `medium`, `confidence` `0.9`.
  - Evidence `logs`, ref the tool: `10 unknown_tool calls from 2 users`.
  - Suggestion: add the tool, or point agents to an existing one.
- Model step:
  - Gets the unknown tool names with their counts, the sessions that ended in an error, and the current tool definitions.
  - Suggests the tool to add, with a description, or names the existing tool agents meant.
  - `targets()` is the tools in `tools/list` plus the unknown tool names in `signals.tools`.
- Fixtures:
  - `missing-tools-valid.json` suggests adding `cancel_order`.
  - `missing-tools-malformed.json` names a tool that is in neither.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `logs/unknown-tool` gives a rule finding and a model finding for `cancel_order`
- [ ] `logs/healthy` gives no rule findings, and with an empty model response no findings at all
- [ ] Custom thresholds are respected (`it.each`)
- [ ] Typecheck, lint and tests pass
- [ ] `missing-tools` row in `plans/MCP/OVERVIEW.md` says `Rules + LLM` and names the rule

## Out of scope

- Long chains working around a gap: `chaining-patterns` already covers recurring chains.
