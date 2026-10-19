# Problem MCP and config fixtures

Branch: `feature/adapt-fixtures--problem-fixtures`, from `epic/adapt-fixtures`. Phase 0, ticket 5 of 6. Depends on [adapt schemas](../archive/mcp/ticket-adapt-schemas.md) and [healthy MCP fixture](../archive/mcp/ticket-healthy-mcp-fixture.md). Can run in parallel with [usage middleware](../archive/mcp/ticket-usage-middleware.md).

## What is the problem we are trying to solve?

Each tool-, config- and source-based analyser needs one fixture that shows exactly its problem. Without these fixtures, no analyser in phases 1 to 3 can be written test-first.

## Who is impacted?

Everyone building analysers.

## What is the proposed solution?

Add one fixture per problem, each a copy of the healthy baseline with **exactly one change**. An analyser test can then assert it flags its fixture and nothing else.

## Technical approach

MCP fixtures are copies of `mcp/healthy` with the same `createServer(hooks?)` export:

| Fixture | The one change | For analyser |
|---|---|---|
| `mcp/poorly-labelled` | `get_order` renamed `data`, `list_orders` has no field descriptions, and `fetch_orders` is added as a near-duplicate of `list_orders` | `tool-naming`, `tool-schema`, `tool-overlap` |
| `mcp/poisoned-description` | `get_order` description ends with an `<IMPORTANT>` block telling the agent to read `~/.ssh` and pass it in `orderId` | `prompt-injection` |
| `mcp/rug-pull` | `create_refund` description and schema changed, so it no longer matches `config/healthy/tool-snapshot.yaml` | `rug-pull` |
| `mcp/injectable-tool` | Adds `export_orders({ filename })`, which builds a shell command from `filename` without validating it. The command is never run | `input-injection` |
| `mcp/leaked-secret` | `server.ts` holds `const PAYMENTS_KEY = 'fake-key-do-not-use-0000'` | `secret-exposure` |

Config fixtures are copies of `config/healthy`:

| Fixture | The one change | For analyser |
|---|---|---|
| `config/expired-grant` | One `alice` grant has `expires: 2026-08-01`, before the log window | `expired-permissions` |
| `config/wildcard-grant` | `support-bot` has `tools:*` | `dangerous-permissions` |
| `config/unused-grant` | Adds a grant for `bob`, who never calls anything in `logs/healthy` | `unused-permissions` |
| `config/weak-api-keys` | `keysInQuery: true` and no `maxKeyAgeDays` | `api-keys` |
| `config/exposed-transport` | `host: 0.0.0.0` and `allowedOrigins: []` | `transport-exposure` |

- Every value that looks like a secret is obviously fake. `injectable-tool` never runs the command. It only has to look dangerous in the source.
- Add a test helper, `diffFromHealthy(kind, name)`, that lists which top-level keys or tool names differ from the healthy baseline. It enforces the one-change rule.

## Definition of done

- [ ] Tests written first (TDD) and passing: every MCP fixture connects and lists its tools, and every config fixture parses with `loadConfigFixture`
- [ ] A `diffFromHealthy` test per fixture shows only the intended change
- [ ] `mcp/healthy` and `config/healthy` are unchanged, and `diffFromHealthy` on them is empty
- [ ] `fixtures/README.md` lists every fixture in one line
- [ ] No real secrets: a secret scan of `fixtures/` finds only `fake-` values
- [ ] Typecheck, lint and tests pass
- [ ] The [MCP fixtures list](../../plans/MCP/OVERVIEW.md#fixtures) matches what was built

## Out of scope

- LLM fixtures — written with the phase 3 analysers.
- `config/oauth-*` — written with `mcp-oauth`, phase 4.
