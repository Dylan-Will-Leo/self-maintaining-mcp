# `missing-tools` analyser

Branch: `feature/adapt-phase-3--missing-tools-analyser`, from `feature/adapt-phase-3--chaining-patterns-analyser`. Phase 3, ticket 28 of 32. Depends on [model in `runAdapt`](ticket-23-model-in-run-adapt.md). Stacked on [`chaining-patterns`](ticket-27-chaining-patterns-analyser.md) because their plan rows are adjacent.

## What is the problem we are trying to solve?

Agents call tools that don't exist: `cancel_order` 10 times from two users in `logs/unknown-tool`. Each call fails with `unknown_tool`. It shows a task the server can't do, or a tool the agent can't find.

## Who is impacted?

Agents that can't finish the task, and maintainers who don't know what users ask for.

## What is the proposed solution?

Flag tools agents keep asking for, and suggest the tool to add, or the existing tool they meant.

## Technical approach

- `src/mcp/analysers/missing-tools.ts` exports `createMissingToolsAnalyser(thresholds?)`. Category `optimisation`.
- A candidate is a tool name with at least `minCalls` events with `errorCode: 'unknown_tool'`, default `5`.
- The model gets each candidate, its call count and users, and the current tool definitions. It returns `{ tools: { tool, existingTool?, description, suggestion }[] }`. `existingTool`, if set, must be in `tools/list`.
- One finding per candidate:

  | Field | Value |
  |---|---|
  | `target` | `{ kind: 'tool', name: 'cancel_order' }` |
  | `urgency` | `medium` |
  | `confidence` | `0.7` |
  | `evidence` | `logs`, ref the tool: `10 unknown_tool calls from 2 users` |
  | `suggestion` | Add the tool with the model's description, or point agents to `existingTool` |

- Fixtures: `missing-tools-valid.json` suggests adding `cancel_order`. `missing-tools-malformed.json` names an `existingTool` that isn't in `tools/list`.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `logs/unknown-tool` gives exactly one finding, for `cancel_order`
- [ ] `logs/healthy` gives no candidates and makes no model call
- [ ] Custom thresholds are respected (`it.each`)
- [ ] Typecheck, lint and tests pass
- [ ] `missing-tools` row in `plans/MCP/OVERVIEW.md` says phase 3 covers unknown tools only

## Out of scope

- Sessions that end in failure: no fixture separates them from `tool-confusion`'s sessions yet.
- Long chains working around a gap: `chaining-patterns` already suggests a tool for recurring chains.
