# Adapt signals

Branch: `feature/adapt-phase-1--adapt-signals`, from `epic/adapt-phase-1`. Phase 1, ticket 1 of 10.

## What is the problem we are trying to solve?

Every log-based analyser needs the same statistics: calls per tool, per-user activity, latency percentiles and error counts. If each analyser computes them from raw usage events, the maths gets duplicated and the copies drift apart. The plan says the orchestrator computes `Signals` once and shares them. Nothing does that yet.

## Who is impacted?

Everyone building analysers in phases 1 to 3.

## What is the proposed solution?

A pure function that turns the usage events of one window into `Signals`.

## Technical approach

- `src/mcp/signals.ts` exports `computeSignals(events: readonly UsageEvent[]): Signals` and the types below. Re-export from `src/mcp/index.ts`.

  ```ts
  type ToolStats = {
    calls: number;               // every event for the tool, including denied
    okCalls: number;
    deniedCalls: number;
    errorsByCode: Readonly<Record<string, number>>;  // tool_error, timeout, unknown_tool, protocol_error
    users: readonly string[];    // sorted
    p50Ms: number;
    p95Ms: number;
    maxMs: number;
  };
  type UserStats = { calls: number; tools: readonly string[]; firstTs: string; lastTs: string };
  type Signals = {
    tools: ReadonlyMap<string, ToolStats>;  // keyed by tool name, including tools not in tools/list
    users: ReadonlyMap<string, UserStats>;  // keyed by userId
  };
  ```

- Percentiles use nearest rank. The duration percentiles leave out `denied` and `unknown_tool` events, because those calls never reached a tool. A tool with no timed events has `0` for all three.
- `computeSignals` doesn't filter by window. `runAdapt` filters events before calling it.
- Call sequences per session are left out. `chaining-patterns` adds them in phase 3.

## Definition of done

- [x] Tests written first (TDD) and passing against `logs/healthy`, `logs/slow-tool` and `logs/unknown-tool`, using `toEqual` on the stats of one tool each
- [x] `logs/slow-tool`: `list_orders` has `p95Ms: 8000` and `errorsByCode.timeout: 24`
- [x] `logs/unknown-tool`: `cancel_order` appears in `tools` with `p95Ms: 0`
- [x] No events gives empty maps. Percentiles are checked with `it.each` on small inline event lists (1, 2, 20 and 21 events)
- [x] Typecheck, lint and tests pass
- [x] `Signals` added to [MCP types](../../../plans/MCP/OVERVIEW.md#types)
