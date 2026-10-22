# `tool-confusion` analyser

Branch: `feature/adapt-phase-2--tool-confusion-analyser`, from `epic/adapt-phase-2`. Phase 2, ticket 15 of 21. Depends on [session signals](../archive/mcp/ticket-12-session-signals.md).

## What is the problem we are trying to solve?

When a tool's name, description or schema misleads an agent, the agent sends bad arguments, gets an `isError` result, retries with different arguments or gives up and tries another tool. Each attempt costs tokens and time, and the logs show it, but nobody reads them.

## Who is impacted?

Agents calling the server, the users behind them, and maintainers who see failed tasks but not their cause.

## What is the proposed solution?

Flag tools that agents repeatedly get wrong, with how often it happens and what the agent did next.

## Technical approach

- `src/mcp/analysers/tool-confusion.ts` exports `createToolConfusionAnalyser(thresholds?)`. Category `optimisation`.
- A confused session for a tool is one in `signals.sessions` where a call to the tool ends with `errorCode: 'tool_error'`, and the next call in the session is either:
  - a retry: the same tool with a different `argsHash`, or
  - a replacement: a different tool.
- Only `tool_error` counts. `timeout` and `protocol_error` belong to `tool-performance`, and `unknown_tool` to `missing-tools`. Otherwise `logs/slow-tool` and `logs/unknown-tool` would be flagged here.
- Defaults:

  | Threshold | Default |
  |---|---|
  | `minSessions` | `5` sessions that call the tool |
  | `confusedRate` | `0.1` of those sessions |

- One finding per tool:

  | Field | Value |
  |---|---|
  | `target` | `{ kind: 'tool', name }` |
  | `urgency` | `high` if `tool_error` is over 50% of the tool's calls, else `medium` |
  | `confidence` | `0.8` |
  | `evidence` | `logs`, ref `<tool>`: `12 of 48 sessions fail then retry with changed arguments`, and one line per replacement tool: `9 sessions switch to list_orders after an error` |
  | `suggestion` | Clarify the parameter names and descriptions that agents get wrong, and say when to use this tool instead of the replacement |

- **Rules only in phase 2.** The model step that reads the schema and words the suggestion lands in phase 3, as for `overused-tools`. Update the plan row.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `logs/confused-agent` gives exactly one finding, for `get_order`, with a retry line and a `list_orders` replacement line
- [ ] `logs/healthy`, `logs/slow-tool` and `logs/unknown-tool` give no findings
- [ ] An error followed by a retry with the same `argsHash` isn't counted as confusion
- [ ] Custom thresholds are respected (`it.each`)
- [ ] Typecheck, lint and tests pass
- [ ] `tool-confusion` row in `plans/MCP/OVERVIEW.md` says the model step lands in phase 3
