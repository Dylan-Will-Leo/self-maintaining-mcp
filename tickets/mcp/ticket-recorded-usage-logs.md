# Recorded usage log fixtures

Branch: `feature/adapt-fixtures--recorded-usage-logs`, from `epic/adapt-fixtures`. Phase 0, ticket 6 of 6. Depends on [healthy MCP fixture](../archive/mcp/ticket-healthy-mcp-fixture.md) and [usage middleware](../archive/mcp/ticket-usage-middleware.md).

## What is the problem we are trying to solve?

Log-based analysers need usage logs that show each problem. Hand-typed JSONL drifts from what `withUsage` really writes, and it's tedious to keep consistent across hundreds of events.

## Who is impacted?

Everyone building log-based analysers and `Signals`.

## What is the proposed solution?

Record each log by running a scripted session through `withUsage` on `mcp/healthy` with a fake clock. The scripts are committed, so any log can be regenerated with one command when `UsageEvent` changes.

## Technical approach

- `fixtures/logs/scripts/<name>.ts` each export `const scenario: Scenario`, a list of steps: `{ at, userId, sessionId, tool, args, latencyMs }`.
- `fixtures/logs/scripts/record.ts` runs a scenario: it builds `mcp/healthy` with `withUsage`, a memory sink and a fake clock. The clock is set to `at` before each call, and `beforeCall` advances it by `latencyMs`. The result is written as `fixtures/logs/<name>.jsonl`.
- `npm run fixtures:logs` regenerates every log. It's run by hand, never by tests.
- Log window for every scenario: `2026-09-01T00:00:00Z` to `2026-09-30T23:59:59Z`. Users and fake keys come from `config/healthy`.
- Scenarios. Each differs from `healthy` in one way:

  | Log | Shows |
  |---|---|
  | `healthy` | About 200 calls across all four tools by `alice` and `support-bot`. All `ok`, p95 under 300 ms, no repeated arguments within a session |
  | `unused-tool` | `delete_order` never called |
  | `overused-tool` | `get_order` is about 80% of calls, called with the same arguments several times in one session |
  | `slow-tool` | `list_orders` p95 over 5 s, with a few timeouts recorded as `error` / `timeout` |
  | `confused-agent` | `get_order` called with invalid arguments, retried with changed arguments, then replaced by `list_orders` in the same session |
  | `chained-calls` | `list_orders` → `get_order` → `create_refund` repeated in most sessions |
  | `unknown-tool` | Repeated calls to a `cancel_order` tool that doesn't exist |
  | `usage-spike` | `support-bot` makes 50 times its usual calls in one hour |

- Timeouts are simulated: `latencyMs` over a scenario-level `timeoutMs` makes `record.ts` record a `timeout` error. The middleware doesn't enforce timeouts yet.

## Definition of done

- [ ] Tests written first (TDD) and passing: each scenario re-recorded in memory equals its committed `.jsonl` (`toEqual`), so the logs regenerate identically
- [ ] Every event in every log parses with `UsageEventSchema`
- [ ] A test per scenario checks its defining property, for example no `delete_order` events in `unused-tool`
- [ ] `healthy` has no unknown tools, no `denied` or `error` outcomes, and p95 under 300 ms
- [ ] `fixtures/README.md` lists every log in one line
- [ ] Typecheck, lint and tests pass
- [ ] The [MCP fixtures list](../../plans/MCP/OVERVIEW.md#fixtures) matches what was built

## Out of scope

- `logs/injected-output.jsonl` — `UsageEvent` doesn't store tool output, so a log can't show an injected output. Needs a plan decision first.
