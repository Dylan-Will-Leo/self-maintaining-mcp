# Fixtures

One line per fixture. Load them through `test/fixtures.ts`, never by path.

| Fixture | Shows |
|---|---|
| `mcp/healthy` | Baseline `orders` server: four well-named tools on three fake orders, field descriptions, annotations, `isError` for unknown orders |
| `config/healthy` | Baseline `orders` server: localhost HTTP, API keys with a 90-day maximum age, rate limit, least-privilege grants, nothing expired |
| `logs/healthy` | About 200 calls by `alice` and `support-bot` across all four tools: all `ok`, p95 under 300 ms, no repeated arguments in a session |
| `logs/unused-tool` | `delete_order` never called |
| `logs/overused-tool` | `get_order` is 80% of calls, repeated with the same arguments in each session |
| `logs/slow-tool` | `list_orders` p95 over 5 s, with `timeout` errors |
| `logs/confused-agent` | `get_order` fails on invalid arguments, is retried with changed arguments, then replaced by `list_orders` |
| `logs/chained-calls` | `list_orders` → `get_order` → `create_refund` in most sessions |
| `logs/unknown-tool` | Repeated calls to `cancel_order`, which doesn't exist |
| `logs/usage-spike` | `support-bot` makes 50 times its usual hourly calls on 2026-09-20 at 14:00 |

Logs are recorded, not hand-typed: `fixtures/logs/scripts/<name>.ts` holds each scenario. Regenerate every log with `npm run fixtures:logs` after changing `UsageEvent`, `withUsage` or a scenario.
