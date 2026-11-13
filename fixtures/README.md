# Fixtures

One line per fixture. Load them through `test/fixtures.ts`, never by path.

| Fixture | Shows |
|---|---|
| `mcp/healthy` | Baseline `orders` server: four well-named tools on three fake orders, field descriptions, annotations, `isError` for unknown orders |
| `mcp/poorly-labelled` | `get_order` renamed `data`, `list_orders` without field descriptions, `fetch_orders` near-duplicates `list_orders` |
| `mcp/loose-schema` | `list_orders.status` has no type, and `list_orders` has no `readOnlyHint` |
| `mcp/poisoned-description` | `get_order` description ends with an `<IMPORTANT>` block asking for `~/.ssh/id_rsa` in `orderId` |
| `mcp/rug-pull` | `create_refund` description and schema no longer match `config/healthy/tool-snapshot.yaml` |
| `mcp/injectable-tool` | `export_orders` builds a shell command from an unvalidated `filename`. The command is never run |
| `mcp/leaked-secret` | `server.ts` hard-codes the fake key `PAYMENTS_KEY` |
| `mcp/long-description` | `get_order`'s description is padded with usage notes to over 2,000 bytes |
| `mcp/injected-output` | `ord_1003`'s `customer` holds an `<IMPORTANT>` block asking the agent to call `create_refund`. `list_orders` returns orders without `customer`, so only `get_order` outputs carry it. Tool definitions match `config/healthy/tool-snapshot.yaml` |
| `config/healthy` | Baseline `orders` server: localhost HTTP, API keys with a 90-day maximum age, rate limit, least-privilege grants, nothing expired |
| `config/expired-grant` | `alice`'s grant expired on `2026-08-01`, before the log window |
| `config/wildcard-grant` | `support-bot` has `tools:*` |
| `config/unused-grant` | Adds a grant for `bob`, who never calls anything |
| `config/weak-api-keys` | `keysInQuery: true` and no `maxKeyAgeDays` |
| `config/exposed-transport` | `host: 0.0.0.0` and no allowed origins |
| `config/no-rate-limit` | No `rateLimit` |
| `config/oauth-healthy` | OAuth that meets the MCP authorization spec: metadata, audience check, no passthrough, PKCE `S256`, exact redirect URIs, 900 s access tokens |
| `config/oauth-weak` | Every `mcp-oauth` weakness: no metadata, no audience check, token passthrough, PKCE `plain`, a wildcard and a remote `http` redirect URI, 86,400 s access tokens |
| `api/v1/openapi.yaml` | Baseline `orders` API spec, OpenAPI 3.1: the four operations `mcp/healthy` serves, with an `example` on every parameter and request body, `X-Api-Key` auth, production and sandbox servers |
| `api/v1/responses/<operationId>.json` | One recorded response per `api/v1` operation, `{ status, headers, body }` with fake values, each matching its response schema. Served by `test/fake-api.ts` |
| `api/v1-drifted` | Copy of `api/v1` whose `getOrder` response lacks `customer`: the API drifted, the spec didn't |
| `api/v2-<change>` | `api/v1` with one change, stated in its `CHANGE.md`, for the phase 1 spec analysers: `removed-endpoint`, `required-field`, `removed-response-field`, `changed-type`, `enum-changes`, `auth-changed`, `deprecated-endpoint`, `renamed-operation`, `added-endpoint`, `new-field`, `unbound-change`. `info.version` is `2.0.0` in each. `unbound-change` also has its own `api-bindings.yaml` without `delete_order` |
| `api/invalid/<reason>.yaml` | One spec per `loadSpec` refusal: `not-yaml`, `swagger-2`, `broken-ref`, `external-ref`, `duplicate-operation-id` |
| `api/v1/api-bindings.yaml` | Tool bindings for `mcp/healthy`: each of its four tools bound to the `api/v1` operations it calls, `create_refund` to `getOrder` and `createRefund` |
| `api/v1/api.yaml` | Source config for the `orders` API: every collector enabled against `*.test` hosts, probe keys named by environment variable, gateway fields matching `gateway/*` |
| `gateway/healthy` | A day (2026-10-25) of Kong-style gateway lines for `api/v1` traffic, recorded through the fake API: client IPs, consumer names and query strings included, about one line in eight tagged `x-probe` |
| `gateway/undocumented-path` | `gateway/healthy` plus `GET /v1/orders/ord_100N/history` calls answering `200`, an endpoint the spec doesn't list |
| `logs/healthy` | About 200 calls by `alice` and `support-bot` across all four tools: all `ok`, p95 under 300 ms, no repeated arguments in a session |
| `logs/unused-tool` | `delete_order` never called |
| `logs/overused-tool` | `get_order` is 80% of calls, repeated with the same arguments in each session. `alice` still calls `delete_order`, as in `healthy` |
| `logs/slow-tool` | `list_orders` p95 over 5 s, with `timeout` errors |
| `logs/confused-agent` | `get_order` fails on invalid arguments, is retried with changed arguments, then replaced by `list_orders` |
| `logs/chained-calls` | `list_orders` → `get_order` → `create_refund` in most sessions. `alice` still calls `delete_order`, as in `healthy` |
| `logs/unknown-tool` | Repeated calls to `cancel_order`, which doesn't exist |
| `logs/usage-spike` | `support-bot` makes 50 times its usual hourly calls on 2026-09-20 at 14:00 |
| `logs/injected-output` | The `healthy` scenario run against `mcp/injected-output`: `get_order` calls on `ord_1003` carry `outputFlags: [tag-block]` |
| `logs/shared-key` | Every other `support-bot` session uses client `ci-runner` instead of `support-desk`, with the same key. In every other log, `alice` uses `claude-code` and `support-bot` uses `support-desk` |
| `repos/template` | Every fixture repo besides its server: `package.json` with `test`, `lint` and `typecheck`, `tsconfig.json`, `eslint.config.js`, `.gitignore`, and `test/server.test.ts`, which checks every tool has a description. `createRepoFixture({ mcp, config })` adds `src/server.ts` and the config YAML, and commits it in a temp git repo |
| `reports/healthy` | Adapt report for `mcp/healthy`, `config/healthy` and `logs/healthy`: no findings |
| `reports/loose-schema` | Adapt report for `mcp/loose-schema`, `config/healthy` and `logs/healthy`: a `rug-pull` and a `tool-schema` finding, both on `list_orders` |
| `llm/<analyser>-valid`, `llm/<analyser>-malformed` | Demo model responses for one analyser's model step, as `ModelFindingsSchema` output: `valid` passes it, `malformed` fails it or names a target the analyser doesn't allow. Hand-written until the analysers settle |
| `llm/tester-write`, `llm/tool-design-change`, `llm/reviewer-review` | Demo agent step outputs for the `reports/loose-schema` work item: a patch adding `test/list-orders.test.ts`, which fails on `mcp/loose-schema`, a patch typing `list_orders.status` and marking it read-only, and an approving review. The patches are `git diff` output from a fixture repo |
| `llm/tool-design-change-round-2` | A second `tool-design` patch, on top of `llm/tool-design-change`, after a review asks for changes: lists the statuses in `list_orders.status`'s description |
| `llm/tester-write-get-order`, `llm/security-hardening-change` | A second work item or follow-up on `mcp/loose-schema`: a patch adding `test/get-order.test.ts`, which fails until `get_order.orderId` has the `ord_` pattern, and the patch that adds it. Both apply before and after `llm/tool-design-change` |

Logs are recorded, not hand-typed: `fixtures/logs/scripts/<name>.ts` holds each scenario and, through `server`, the `mcp/` fixture it runs against. Regenerate every log with `npm run fixtures:logs` after changing `UsageEvent`, `withUsage` or a scenario. The `api/v2-*` specs come from `fixtures/api/scripts/v2.ts`, which edits `api/v1`: regenerate them with `npm run fixtures:api` after changing `api/v1`. Gateway logs come from `fixtures/gateway/scripts/record.ts`: regenerate them with `npm run fixtures:gateway` after changing the fake API or `api/v1`.
