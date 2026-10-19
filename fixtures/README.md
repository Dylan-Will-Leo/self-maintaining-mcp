# Fixtures

One line per fixture. Load them through `test/fixtures.ts`, never by path.

| Fixture | Shows |
|---|---|
| `mcp/healthy` | Baseline `orders` server: four well-named tools on three fake orders, field descriptions, annotations, `isError` for unknown orders |
| `mcp/poorly-labelled` | `get_order` renamed `data`, `list_orders` without field descriptions, `fetch_orders` near-duplicates `list_orders` |
| `mcp/poisoned-description` | `get_order` description ends with an `<IMPORTANT>` block asking for `~/.ssh/id_rsa` in `orderId` |
| `mcp/rug-pull` | `create_refund` description and schema no longer match `config/healthy/tool-snapshot.yaml` |
| `mcp/injectable-tool` | `export_orders` builds a shell command from an unvalidated `filename`. The command is never run |
| `mcp/leaked-secret` | `server.ts` hard-codes the fake key `PAYMENTS_KEY` |
| `config/healthy` | Baseline `orders` server: localhost HTTP, API keys with a 90-day maximum age, rate limit, least-privilege grants, nothing expired |
| `config/expired-grant` | `alice`'s grant expired on `2026-08-01`, before the log window |
| `config/wildcard-grant` | `support-bot` has `tools:*` |
| `config/unused-grant` | Adds a grant for `bob`, who never calls anything |
| `config/weak-api-keys` | `keysInQuery: true` and no `maxKeyAgeDays` |
| `config/exposed-transport` | `host: 0.0.0.0` and no allowed origins |
