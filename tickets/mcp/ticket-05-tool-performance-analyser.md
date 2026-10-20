# `tool-performance` analyser

Branch: `feature/adapt-phase-1--tool-performance-analyser`, from `epic/adapt-phase-1`. Phase 1, ticket 5 of 10. Depends on [run adapt](../archive/mcp/ticket-02-run-adapt.md).

## What is the problem we are trying to solve?

A slow or timing-out tool makes agents retry, burn tokens or give up. The maintainer only sees it if someone complains.

## Who is impacted?

Agents calling the server, and the users behind them.

## What is the proposed solution?

Flag tools whose p95 latency or failure rate crosses a threshold, with the numbers as evidence.

## Technical approach

- `src/mcp/analysers/tool-performance.ts` exports `createToolPerformanceAnalyser(thresholds?)`. Category `optimisation`. Defaults:

  | Threshold | Default |
  |---|---|
  | `minCalls` | `20`. Tools with fewer calls are ignored |
  | `p95Ms` | `2000` |
  | `failureRate` | `0.05` |

- Failures are `timeout` and `protocol_error` only. `tool_error` and `unknown_tool` are agent mistakes, left to `tool-confusion` and `missing-tools`. Otherwise `logs/confused-agent` would be flagged here.
- One finding per tool, listing every crossed threshold as its own evidence line:

  | Field | Value |
  |---|---|
  | `target` | `{ kind: 'tool', name }` |
  | `urgency` | `high` if the failure rate is above 50%, else `medium` |
  | `confidence` | `0.9` |
  | `evidence` | `logs`, ref `<tool>`, detail such as `p95 8000 ms over 137 calls (threshold 2000 ms)` or `24 of 137 calls timed out (17.5%)` |
  | `suggestion` | Add pagination or caching, or raise the server timeout. Pick based on which threshold was crossed |

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `logs/slow-tool` gives exactly one finding, for `list_orders`, `medium`, with two evidence lines
- [ ] `logs/healthy` and `logs/confused-agent` give no findings
- [ ] A tool under `minCalls` with a high p95 gives no finding
- [ ] Custom thresholds are respected (`it.each`)
- [ ] Typecheck, lint and tests pass
