# `overused-tools` analyser

Branch: `feature/adapt-phase-2--overused-tools-analyser`, from `epic/adapt-phase-2`. Phase 2, ticket 14 of 21. Depends on [session signals](ticket-12-session-signals.md).

## What is the problem we are trying to solve?

When agents call one tool far more than the others, or call it again with the same arguments in the same session, the server is doing repeated work and the agent is spending tokens on answers it already has. The maintainer doesn't see the pattern, because every single call succeeds.

## Who is impacted?

MCP server maintainers paying for the load, and agents paying for the tokens.

## What is the proposed solution?

Flag tools that take a large share of all calls or are repeated with the same arguments within sessions. Suggest caching, batching or pagination, based on the pattern.

## Technical approach

- `src/mcp/analysers/overused-tools.ts` exports `createOverusedToolsAnalyser(thresholds?)`. Category `optimisation`. Defaults:

  | Threshold | Default |
  |---|---|
  | `minCalls` | `50` calls in the window across all tools. Fewer and the analyser returns nothing |
  | `share` | `0.75` of all calls. `list_orders` is 64% of `logs/healthy`, so a lower default flags the baseline |
  | `repeatRate` | `0.2`: repeated calls as a share of the tool's calls |

- A repeated call is a call whose `tool` and `argsHash` already appeared earlier in the same session, from `signals.sessions`.
- One finding per tool, with one evidence line per crossed threshold:

  | Field | Value |
  |---|---|
  | `target` | `{ kind: 'tool', name }` |
  | `urgency` | `medium` |
  | `confidence` | `0.8` |
  | `evidence` | `logs`, ref `<tool>`, detail such as `80% of 212 calls` or `96 of 170 calls repeat arguments already sent in the same session` |
  | `suggestion` | Repeats → cache results per session. Share only → batch lookups or page results |

- **Rules only in phase 2.** The plan marks this analyser `Rules + LLM`, but the model joins `AnalyserDeps` in phase 3. Phase 3 adds a model step that rewrites the suggestion for the tool. Update the plan row to say so.

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] `logs/overused-tool` gives exactly one finding, for `get_order`, with two evidence lines
- [x] `logs/healthy`, `logs/chained-calls` and `logs/confused-agent` give no findings
- [x] A window under `minCalls` gives no findings
- [x] Custom thresholds are respected (`it.each`)
- [x] Typecheck, lint and tests pass
- [x] `overused-tools` row in `plans/MCP/OVERVIEW.md` says the model step lands in phase 3
