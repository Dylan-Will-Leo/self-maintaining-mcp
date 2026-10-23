# `missing-tools` analyser

Branch: `feature/adapt-phase-3--missing-tools-analyser`, from `feature/adapt-phase-3--chaining-patterns-analyser`. Phase 3, ticket 29 of 33. Depends on [model step](ticket-23-model-step.md). Stacked on [`chaining-patterns`](ticket-28-chaining-patterns-analyser.md) because their plan rows are adjacent.

## What is the problem we are trying to solve?

Agents call tools that don't exist: `cancel_order` 10 times from two users in `logs/unknown-tool`. Each call fails with `unknown_tool`. It shows a task the server can't do, or a tool the agent can't find.

## Who is impacted?

Agents that can't finish the task, and maintainers who don't know what users ask for.

## What is the proposed solution?

Flag tools agents keep asking for, and suggest the tool to add, or the existing tool they meant. The model does all the judging: there are no rules.

## Technical approach

- `src/mcp/analysers/missing-tools.ts` exports `createMissingToolsAnalyser()`. Category `optimisation`.
- Model only. `analyse` returns no findings. The prompt is built with `modelStepPrompt(task, dataKeys, { ruleFindings: false })`, so it never mentions rules.
- Model step:
  - Gets every tool name in `signals.tools` that isn't in `tools/list`, with its `unknown_tool` call count and users, and the current tool definitions. No minimum call count: the model judges which ones matter.
  - Suggests the tool to add, with a description, or names the existing tool agents meant.
  - Target `{ kind: 'tool', name: <unknown tool> }`.
  - `targets()` is the unknown tool names in `signals.tools`.
- Fixtures:
  - `missing-tools-valid.json` suggests adding `cancel_order`, with evidence `logs`, ref `cancel_order`: `10 unknown_tool calls from 2 users`.
  - `missing-tools-malformed.json` names a tool that agents never called.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `logs/unknown-tool` with the valid fixture gives exactly one finding, a model finding for `cancel_order`
- [ ] `logs/healthy` makes one model call, and with an empty model response gives no findings
- [ ] The malformed fixture gives no findings, and the model step fails
- [ ] The model step's prompt has no rule findings block and never mentions rules
- [ ] Typecheck, lint and tests pass
- [ ] `missing-tools` row in `plans/MCP/OVERVIEW.md` says `LLM`, covers unknown tools only, and says what the model gets

## Out of scope

- Sessions that end in failure: no fixture separates them from `tool-confusion`'s sessions yet.
- Long chains working around a gap: `chaining-patterns` already covers recurring chains.
