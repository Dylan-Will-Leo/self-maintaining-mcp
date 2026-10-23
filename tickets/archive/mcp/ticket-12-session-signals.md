# Session and output size signals

Branch: `feature/adapt-phase-2--session-signals`, from `epic/adapt-phase-2`. Phase 2, ticket 12 of 21. Blocks tickets 14, 15 and 16.

## What is the problem we are trying to solve?

`Signals` holds per-tool and per-user counts only. Three phase 2 analysers need more:

| Analyser | Needs |
|---|---|
| `overused-tools` | Calls with the same tool and `argsHash` in one session |
| `tool-confusion` | The order of calls in one session: an error, then a retry or a different tool |
| `context-footprint` | How large each tool's outputs are |

The plan lists call sequences as a signal, but they aren't built. If each analyser groups events itself, the grouping is written three times and can drift.

## Who is impacted?

Everyone building the phase 2 analysers, and `chaining-patterns` in phase 3.

## What is the proposed solution?

Compute sessions and output sizes once, in `computeSignals`, next to the existing stats.

## Technical approach

- `Signals` gains `sessions: ReadonlyMap<string, readonly UsageEvent[]>`, keyed by `sessionId`. Each session's events are sorted by `ts`, then by their position in the log, so equal timestamps keep log order.
- `ToolStats` gains `p95OutputBytes`: nearest rank, using the same events as `p95Ms`. Denied and `unknown_tool` events never reached the tool, so they're left out.
- Reuse `groupBy` and `nearestRank` in `src/mcp/signals.ts`. No new module.
- Update the `Signals` and `ToolStats` types in `plans/MCP/OVERVIEW.md`.

## Definition of done

- [x] Tests written first (TDD) and passing in `src/mcp/signals.test.ts`
- [x] `logs/healthy` gives one session per `sessionId`, each sorted by `ts`
- [x] Two events with the same `ts` keep their log order
- [x] `p95OutputBytes` leaves out denied and `unknown_tool` events, and is `0` for a tool with only denied calls
- [x] Existing phase 1 analyser and end-to-end tests pass unchanged
- [x] Typecheck, lint and tests pass
- [x] `Signals` and `ToolStats` in `plans/MCP/OVERVIEW.md` updated

## Out of scope

- Recurring call sequences across sessions: that's `chaining-patterns`, phase 3, which can build them from `sessions`.
