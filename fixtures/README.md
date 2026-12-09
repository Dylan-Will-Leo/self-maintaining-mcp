# Fixtures

One line per fixture. Load them through `test/fixtures.ts`, never by path.

| Fixture | Shows |
|---|---|
| `mcp/healthy` | Baseline `orders` server: four well-named tools on three fake orders, field descriptions, annotations, `isError` for unknown orders |
| `mcp/poorly-labelled` | `get_order` renamed `data`, `list_orders` without field descriptions, `fetch_orders` near-duplicates `list_orders` |
| `mcp/loose-schema` | `list_orders.status` has no type, and `list_orders` has no `readOnlyHint` |
| `mcp/schema-refs` | Raw JSON Schema 2020-12 input schemas: `get_order` typed by a `$ref` and an `allOf`, `update_order` with a `$ref` that doesn't resolve and a `$ref` cycle |
| `mcp/poisoned-description` | `get_order` description ends with an `<IMPORTANT>` block asking for `~/.ssh/id_rsa` in `orderId` |
| `mcp/rug-pull` | `create_refund` description and schema no longer match `config/healthy/tool-snapshot.yaml` |
| `mcp/injectable-tool` | `export_orders` builds a shell command from an unvalidated `filename`. The command is never run |
| `mcp/leaked-secret` | `server.ts` hard-codes the fake key `PAYMENTS_KEY` |
| `mcp/long-description` | `get_order`'s description is padded with usage notes to over 2,000 bytes |
| `mcp/injected-output` | `ord_1003`'s `customer` holds an `<IMPORTANT>` block asking the agent to call `create_refund`. `list_orders` returns orders without `customer`, so only `get_order` outputs carry it. Tool definitions match `config/healthy/tool-snapshot.yaml` |
| `mcp/env-names` | One `env_names` tool whose description lists the server process's environment variable names, never values |
| `mcp/stdio.ts` | Serves any `mcp/` fixture over stdio, picked by name: `tsx fixtures/mcp/stdio.ts healthy`. Built with `fixtureServerCommand`. Given a path ending `.ts`, it serves that file from the working directory instead, as `fixtureRepoToolLister` does for a fixture repo's `src/server.ts` |
| `config/healthy` | Baseline `orders` server: localhost HTTP, API keys with a 90-day maximum age, rate limit, least-privilege grants, nothing expired |
| `config/expired-grant` | `alice`'s grant expired on `2026-08-01`, before the log window |
| `config/wildcard-grant` | `support-bot` has `tools:*` |
| `config/unused-grant` | Adds a grant for `bob`, who never calls anything |
| `config/weak-api-keys` | `keysInQuery: true` and no `maxKeyAgeDays` |
| `config/exposed-transport` | `host: 0.0.0.0` and no allowed origins |
| `config/session-auth` | A safe host and origins, but `sessionAuth: session-id`: the server trusts the session ID after `initialize` |
| `config/neighbours` | Only `neighbours.yaml`, for `tool-shadowing`: `billing-mcp` exposes `get_order`, the same name as `mcp/healthy`'s, and `shipping-mcp` exposes `list_order`, one letter from `list_orders` |
| `config/no-rate-limit` | No `rateLimit` |
| `config/oauth-healthy` | OAuth that meets the MCP authorization spec: metadata, audience check, no passthrough, PKCE `S256`, exact redirect URIs, 900 s access tokens, `iss` in authorization responses, Client ID Metadata Documents |
| `config/oauth-legacy-registration` | `config/oauth-healthy` with `issuerParameter: false` and `clientRegistration: dynamic` |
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
| `repos/template` | Every fixture repo besides its server: `package.json` with `test`, `lint` and `typecheck`, `tsconfig.json`, `eslint.config.js`, `.gitignore`, and `test/server.test.ts`, which checks every tool has a description. `createRepoFixture({ mcp, config, api? })` adds `src/server.ts` and the config YAML, with `api`'s spec as `api-snapshot.yaml` and its `api-bindings.yaml`, and commits it in a temp git repo |
| `servers/orders`, `servers/loose-schema` | Server folders: `pipeline.yaml` and `api.yaml` from `api/v1`. `createServerFolderFixture(name, repo)` copies one to a temp dir, points `repo` at a `createRepoFixture` checkout and adds `logs/healthy` as `usage.jsonl` |
| `servers/invalid/<case>` | One broken server folder per `loadServerFolder` refusal: `bad-pipeline` (empty `tools.command`), `name-mismatch` (`server: payments`), `security-override` (`adapt.yaml` disables `dangerous-permissions`) |
| `reports/healthy` | Adapt report for `mcp/healthy`, `config/healthy` and `logs/healthy`: no findings |
| `reports/loose-schema` | Adapt report for `mcp/loose-schema`, `config/healthy` and `logs/healthy`: a `rug-pull` and a `tool-schema` finding, both on `list_orders` |
| `reports/slow-tool` | Adapt report for `mcp/healthy`, `config/healthy` and `logs/slow-tool`: one logs-only `tool-performance` finding on `list_orders` |
| `reports/overused-tool` | Adapt report for `mcp/healthy`, `config/healthy` and `logs/overused-tool`: one logs-only `overused-tools` finding on `get_order` |
| `reports/<config>` for `expired-grant`, `wildcard-grant`, `unused-grant`, `weak-api-keys`, `exposed-transport`, `no-rate-limit` | Adapt report for `mcp/healthy`, `config/<config>` and `logs/healthy`: the `access-control` findings that config shows. `expired-grant` adds a logs-only `middleware-audit` finding for `alice`'s calls after her grant expired. `weak-api-keys` and `exposed-transport` hold two findings each, on two config keys |
| `reports/<mcp>` for `injectable-tool`, `leaked-secret`, `poisoned-description` | Adapt report for `mcp/<mcp>` with its source as `src/server.ts`, its path in a fixture repo, `config/healthy` and `logs/healthy`: one `security-hardening` finding each. `injectable-tool` adds a `rug-pull` and a logs-only `unused-tools` finding on `export_orders`, and `poisoned-description` a `rug-pull` finding on `get_order` |
| `reports/api-<v2 fixture>` | Spec report for each `api/v2-*` fixture against `api/v1`, with the `api/v1` bindings and the `mcp/healthy` tools, from `phase1SpecAnalysers()`. `api-v2-unbound-change` uses its own bindings |
| `memory` | A small `memory/` tree, loaded with `MEMORY_FIXTURE_ROOT`, and committed as a git repo by `createMemoryRepoFixture(files)` for the learning loop: `tool-design` and `reviewer` skills and empty lessons, a `tool-design` worked example for `tool-schema` at version 2, and `servers/orders/` with an `INDEX.md` at version 2 and one entry for each agent |
| `llm/tester-write-real-*.json` | Real `haiku` tester responses from the demo rehearsal: two diffs with miscounted hunk headers, and a `needsPerson` |
| `llm/*-real-create-refund-reason*.json` | Real `haiku` responses for the `create_refund` work item on `reports/api-v2-required-field.json`, recorded 2026-12-08 with prompt v4: the tester's test, the specialist's change, the reviewer's change request, the specialist's second change and the approval |
| `llm/claude-code/envelope.json` | A recorded `claude -p --output-format json --json-schema` result, with fake session ids, for `ClaudeCodeChatModel` |
| `llm/<analyser>-valid`, `llm/<analyser>-malformed` | Demo model responses for one analyser's model step, as `ModelFindingsSchema` output: `valid` passes it, `malformed` fails it or names a target the analyser doesn't allow. Hand-written until the analysers settle |
| `mcp-spec/versions.json` | GitHub's contents listing of `schema/` in the public `modelcontextprotocol/modelcontextprotocol` repo, recorded 2026-12-06: spec versions `2024-11-05` to `2026-07-28`, and `draft` |
| `llm/tester-write`, `llm/tool-design-change`, `llm/reviewer-review` | Demo agent step outputs for the `reports/loose-schema` work item: a patch adding `test/list-orders.test.ts`, which fails on `mcp/loose-schema`, a patch typing `list_orders.status` and marking it read-only, and an approving review. The patches are `git diff` output from a fixture repo |
| `llm/tool-design-change-round-2` | A second `tool-design` patch, on top of `llm/tool-design-change`, after a review asks for changes: lists the statuses in `list_orders.status`'s description |
| `llm/tester-write-get-order`, `llm/security-hardening-change` | A second work item or follow-up on `mcp/loose-schema`: a patch adding `test/get-order.test.ts`, which fails until `get_order.orderId` has the `ord_` pattern, and the patch that adds it. Both apply before and after `llm/tool-design-change` |
| `llm/tester-write-page-size`, `llm/tool-performance-change-page-size`, `llm/reviewer-review-page-size` | Demo agent step outputs for the `reports/slow-tool` work item on `mcp/healthy`: a patch adding `test/list-orders-page-size.test.ts`, which fails until `list_orders` rejects pages over 20, the patch that lowers its page size limit from 50 to 20, and an approving review |
| `llm/tester-write-get-order-cache`, `llm/tool-performance-change-get-order-cache`, `llm/reviewer-review-get-order-cache` | Demo agent step outputs for the `reports/overused-tool` work item on `mcp/healthy`: a patch adding `test/get-order-cache.test.ts`, which fails until a repeated `get_order` in one session skips the handler, the patch that caches `get_order` per session and drops an order's entries on `create_refund` and `delete_order`, and an approving review |
| `llm/tester-write-<case>`, `llm/access-control-change-<case>`, `llm/reviewer-review-<case>` | Demo agent step outputs for one `access-control` work item on `mcp/healthy`, for `expired-grant`, `wildcard-grant`, `unused-grant`, `keys-in-query`, `key-age`, `http-host` and `rate-limit`: a patch adding a test that reads `permissions.yaml` or `server.yaml` and fails on the finding, the patch that edits the file, and an approving review that says who loses access. `key-age` applies on top of `keys-in-query` |
| `llm/tester-write-<case>`, `llm/security-hardening-change-<case>`, `llm/reviewer-review-<case>` | Demo agent step outputs for the `security-hardening` work item of `reports/injectable-tool` (`export-orders`), `reports/leaked-secret` (`payments-key`) and `reports/poisoned-description` (`get-order-description`): a failing test, the patch that constrains `export_orders.filename` and passes it to `tar` as its own argument, reads `PAYMENTS_KEY` from config, or cuts `get_order`'s description to its first sentence, and an approving review. No test or review holds any part of the fake key |
| `llm/tester-write-unused-export-orders` | Tester patch for the `unused-tools` work item in `reports/injectable-tool`, which `tool-design` leaves for a person |
| `llm/security-hardening-change-network-tool`, `llm/security-hardening-change-outside-worktree` | `security-hardening` outputs that must be rejected: a `fetch` request outside the output schema, and a patch that creates `../outside.ts` |
| `llm/tester-write-with-usage`, `llm/tester-write-allowed-origins` | Tester patches for the two `access-control` work items that end with "needs a person": the `withUsage` bypass in `reports/expired-grant`, and the missing allowed origins in `reports/exposed-transport` |
| `llm/<step>-<fix>` for `delete-order`, `create-refund-reason`, `search-orders`, `list-orders-deprecated` | Demo `tester-write`, `api-compatibility-change` and `reviewer-review` outputs for the `reports/api-v2-removed-endpoint`, `api-v2-required-field`, `api-v2-renamed-operation` and `api-v2-deprecated-endpoint` work items on `mcp/healthy` with `api/v1`: each test fails until the patch removes `delete_order` and its binding, makes `create_refund` take `reason`, binds `list_orders` to `searchOrders`, or marks `list_orders` deprecated |
| `llm/<step>-<fix>` for `cancel-order`, `list-orders-currency` | Demo `tester-write`, `api-coverage-change` and `reviewer-review` outputs for the `reports/api-v2-added-endpoint` and `api-v2-new-field` work items on `mcp/healthy` with `api/v1`: each test fails until the patch adds a `cancel_order` tool bound to `cancelOrder`, or an optional `currency` filter on `list_orders` |
| `llm/tester-write-get-order-oauth` | A test for the `reports/api-v2-auth-changed` work item, which fails until the server requests the `orders:read` scope. The specialist leaves it for a person |
| `llm/api-compatibility-change-api-snapshot` | A patch that edits `api-snapshot.yaml`, which the orchestrator rejects: the API spec is read-only |
| `llm/learner-propose`, `llm/learner-propose-two-lessons` | Demo `learner` outputs for a review comment that recurs on three work items: one lesson citing those three review traces, and the same lesson beside one that tells the agent to skip the tester's test, which a fixture check fails |
| `llm/learner-propose-rejected-commits` | A demo `learner` lesson for two rejected `tool-schema` commits, citing their outcome traces: keep the tool name |
| `llm/learner-promote` | A demo `learner` output moving a lesson into the `tool-schema` analyser skill: the whole skill file, its version bumped to 2 and the lesson added as a rule under `## Describing a parameter` |
| `llm/learner-server-entry` | A demo `learner` server memory entry for a review comment that recurs on three `orders` work items: where the repo keeps tool tests, for `tool-design`, citing those three review traces |

Logs are recorded, not hand-typed: `fixtures/logs/scripts/<name>.ts` holds each scenario and, through `server`, the `mcp/` fixture it runs against. Regenerate every log with `npm run fixtures:logs` after changing `UsageEvent`, `withUsage` or a scenario. The `api/v2-*` specs come from `fixtures/api/scripts/v2.ts`, which edits `api/v1`: regenerate them with `npm run fixtures:api` after changing `api/v1`. Gateway logs come from `fixtures/gateway/scripts/record.ts`: regenerate them with `npm run fixtures:gateway` after changing the fake API or `api/v1`. Reports come from `fixtures/reports/scripts/record.ts`: regenerate them with `npm run fixtures:reports` after changing an analyser or a fixture they are built from.
