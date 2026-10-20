# `unused-tools` analyser

Branch: `feature/adapt-phase-1--unused-tools-analyser`, from `epic/adapt-phase-1`. Phase 1, ticket 4 of 10. Depends on [run adapt](../archive/mcp/ticket-02-run-adapt.md).

## What is the problem we are trying to solve?

Tools nobody calls still cost every agent context tokens and give it a wrong option to pick. Nothing tells the maintainer which tools are dead.

## Who is impacted?

MCP server maintainers, and agents that pay for unused tools in their context.

## What is the proposed solution?

Flag every tool in `tools/list` that has no calls in the window, and suggest removing or deprecating it.

## Technical approach

- `src/mcp/analysers/unused-tools.ts` exports `createUnusedToolsAnalyser(options?: { minWindowDays?: number })`, default `7`. Category `optimisation`.
- `appliesTo`: the window is at least `minWindowDays` long and there is at least one event. Without traffic, "unused" means nothing.
- A tool is unused when `signals.tools.get(name)` is missing or has `calls: 0`. Denied calls count as calls, because someone tried to use the tool.
- Finding per unused tool:

  | Field | Value |
  |---|---|
  | `target` | `{ kind: 'tool', name }` |
  | `urgency` | `low` |
  | `confidence` | `0.9` for a window of 28 days or more, else `0.6` |
  | `evidence` | `logs`, ref `<from>..<to>`, detail `0 calls in N days, from M calls to other tools` |
  | `suggestion` | Remove the tool, or merge it into a related tool if it's still needed |

- The plan row's "used by a single user only" check is dropped. In `logs/healthy` only `alice` may call `delete_order`, so the check would flag healthy traffic. The plan row is updated.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `mcp/healthy` + `logs/unused-tool` gives exactly one finding, for `delete_order`
- [ ] `mcp/healthy` + `logs/healthy` gives no findings
- [ ] A 3-day window and an empty log each make the analyser not apply
- [ ] Typecheck, lint and tests pass
- [ ] Plan row for `unused-tools` updated
