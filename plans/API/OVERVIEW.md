# API

The API area watches the APIs our MCP servers wrap. When an API spec changes, the spec diff compares it with the spec snapshot, classifies each spec change and lists the MCP tools it affects through the tool bindings. The result is an API change report that `PIPELINE` uses to update the MCP server.

## Goal

- One spec diff turns two OpenAPI specs plus the tool bindings into an API change report.
- Every breaking change on a bound operation is reported, with the tools it affects. No breaking change on a bound operation is missed.
- Each spec change is actionable alone: an operation, a location in the spec, the before and after values, a severity and the affected tools.
- The same spec diffed with itself produces zero spec changes.

## Scope

- In: loading and validating OpenAPI 3.0 and 3.1 specs, the spec diff, tool bindings, the API change report, fixtures for all of them.
- Out: Swagger 2.0 and non-OpenAPI specs (GraphQL, gRPC) — no server needs them yet.
- Out: changing MCP server code — the spec diff only reports. Writing the change belongs to `PIPELINE`, which consumes the API change report.
- Out: fetching specs from a URL or a repo on a schedule — phase 3, see steps.
- Out: migrating customers' own code — a later area, once the API change report is stable.
- Out: how agents use the MCP server — belongs to `MCP`.

## Design

```
  api-snapshot.yaml (before)      openapi.yaml (after)      api-bindings.yaml
            │                           │                          │
            └──────── loadSpec ─────────┘                          │
                         │ parsed, $refs resolved                  │
                         ▼                                         │
                 match operations                                  │
                         │                                         │
                         ▼                                         │
             diff rules per operation ── spec changes ──► attach tools ◄─┘
                                                              │
                                                              ▼
                                         sort ──► API change report (JSON + Markdown)
```

- The spec diff runs on demand, with the new spec as input. It never calls the API.
- `before` is the spec snapshot: `api-snapshot.yaml` next to `server.yaml`, the last spec the MCP server was updated against. `PIPELINE` replaces it after a successful update.
- `loadSpec` parses YAML or JSON, validates it as OpenAPI 3.0 or 3.1 and resolves every `$ref`. A schema that refers to itself is compared by its `$ref` name, not expanded.
- **Operations are matched by `operationId`**, falling back to the operation key (method and path) when either side has no `operationId`. Path parameter names are ignored in the operation key: `GET /orders/{id}` matches `GET /orders/{orderId}`.
- Diff rules are deterministic and run per matched operation. An operation in only one spec is `operation-removed` or `operation-added`. A rename shows as both. From phase 2, a model step adds an `operation-renamed` change that names the pair; the two rule changes stay.
- **Direction decides severity.** Narrowing what the API accepts (a new required parameter, a removed enum value in a request) or what it returns (a removed response field) is breaking. Widening a request is additive. Widening a response enum is additive, see open questions.
- Each spec change lists the tools bound to its operation. A spec change on an unbound operation is still reported, with no tools.
- The API change report is sorted by severity, then operation key, then location.

## Change kinds

| Kind | Severity | Example |
|---|---|---|
| `operation-removed` | `breaking` | `DELETE /orders/{id}` is gone |
| `operation-added` | `additive` | `POST /orders/{id}/cancel` is new |
| `operation-deprecated` | `deprecation` | `deprecated: true` added to `listOrders` |
| `parameter-removed` | `breaking` | query parameter `status` is gone |
| `parameter-added` | `breaking` if required, else `additive` | required header `Idempotency-Key` |
| `parameter-required` | `breaking` | `limit` was optional, now required |
| `parameter-type-changed` | `breaking` | `limit` changed from `integer` to `string` |
| `request-field-removed` | `breaking` | `reason` no longer accepted in the request body |
| `request-field-required` | `breaking` | `reason` in the request body is now required |
| `request-field-type-changed` | `breaking` | `amount` changed from `integer` to `string` |
| `response-field-removed` | `breaking` | `customer` no longer in the `200` response |
| `response-field-added` | `additive` | `currency` added to the `200` response |
| `response-field-type-changed` | `breaking` | `totalCents` changed from `integer` to `number` |
| `enum-value-removed` | `breaking` | `refunded` removed from `status` |
| `enum-value-added` | `additive` | `cancelled` added to `status` |
| `response-status-removed` | `breaking` | `404` is no longer documented |
| `security-changed` | `breaking` | `getOrder` now requires OAuth instead of an API key |
| `server-url-changed` | `breaking` | `servers[0].url` moved to `https://api.example.test/v2` |

## Types

```ts
type SpecChangeSeverity = 'breaking' | 'deprecation' | 'additive';
type HttpMethod = 'get' | 'put' | 'post' | 'delete' | 'patch' | 'head' | 'options' | 'trace';
type ChangeKind =
  | 'operation-removed' | 'operation-added' | 'operation-deprecated'
  | 'parameter-removed' | 'parameter-added' | 'parameter-required' | 'parameter-type-changed'
  | 'request-field-removed' | 'request-field-required' | 'request-field-type-changed'
  | 'response-field-removed' | 'response-field-added' | 'response-field-type-changed'
  | 'enum-value-removed' | 'enum-value-added' | 'response-status-removed'
  | 'security-changed' | 'server-url-changed'
  | 'operation-renamed';        // phase 2, from the model step

type Operation = {
  key: string;                // `GET /orders/{}`: upper-case method, path parameters emptied
  operationId?: string;
  method: HttpMethod;
  path: string;               // as written in the spec
};

type ApiSpec = {
  title: string;              // info.title
  version: string;            // info.version
  openapi: '3.0' | '3.1';
  document: OpenAPIV3.Document | OpenAPIV3_1.Document; // $refs resolved
  operations: Operation[];
};

type ToolBinding = { tool: string; operations: string[] }; // operationId or operation key
type ToolBindings = { bindings: ToolBinding[] };           // api-bindings.yaml

type SpecChange = {
  id: string;                 // hash of kind + operation + location, stable across runs
  kind: ChangeKind;
  severity: SpecChangeSeverity;
  operation: string;          // operationId, else operation key
  location: string;           // JSON pointer in `after`, or in `before` for removals
  before?: string;            // value in `before`, as canonical JSON
  after?: string;             // value in `after`, as canonical JSON
  detail: string;             // one line
  tools: string[];            // bound tools, sorted; empty for unbound operations
};

type ApiChangeReport = {
  server: string;
  api: { title: string; before: string; after: string }; // info.version of each spec
  generatedAt: string;
  changes: SpecChange[];
  tools: { tool: string; breaking: number; changes: string[] }[]; // ids of spec changes per tool, sorted by tool
};
```

Example spec change, as rendered in the Markdown report:

```md
### breaking · `request-field-required` · `createRefund`
Body field `reason` is now required. Affects `create_refund`.
- `/paths/~1orders~1{orderId}~1refunds/post/requestBody/content/application~1json/schema/required`
- before: `["amountCents"]`, after: `["amountCents","reason"]`
```

## Contracts

### `loadSpec`
Parses and validates one OpenAPI spec and resolves its `$ref`s.

| | |
|---|---|
| Input | `(text: string)` — YAML or JSON |
| Output | `Promise<ApiSpec>` |
| Errors | `InvalidSpec` — not YAML or JSON, not OpenAPI 3.0 or 3.1, fails schema validation, a `$ref` that doesn't resolve, or a duplicate `operationId` |
| Side effects | None. External `$ref`s (other files, URLs) are refused, not fetched |

### Tool bindings
`api-bindings.yaml` next to `server.yaml`, validated by `ToolBindingsSchema`. Lists which operations each MCP tool calls. Written by hand for now; `PIPELINE` keeps it in sync once it generates tools.

```yaml
bindings:
  - tool: get_order
    operations: [getOrder]
  - tool: create_refund
    operations: [getOrder, createRefund]
```

### `runSpecDiff`
Diffs two specs and returns the API change report for one MCP server.

| | |
|---|---|
| Input | `(input: { server: string; before: ApiSpec; after: ApiSpec; bindings: ToolBindings }, deps: { clock: Clock })` |
| Output | `ApiChangeReport` |
| Errors | `InvalidBindings` — a binding names an operation that isn't in `before`, or a tool appears twice |
| Side effects | None in phase 1. From phase 2: LLM call — model from `config.models.specDiff`, via OpenRouter, for rename detection only |

### `renderChangeReport`
Renders an API change report as Markdown, spec changes grouped by severity.

| | |
|---|---|
| Input | `ApiChangeReport` |
| Output | `string` |
| Errors | None |
| Side effects | None |

## Fixtures

Each change kind needs one problem fixture, and `api/v1` diffed with itself yields zero spec changes. Every `v2-*` spec is a copy of `v1` with one change.

```
fixtures/
  api/v1/                        # baseline orders API: getOrder, listOrders, createRefund, deleteOrder
                                 #   openapi.yaml, api-bindings.yaml for mcp/healthy, recorded responses
  api/v2-removed-endpoint/       # deleteOrder removed
  api/v2-added-endpoint/         # cancelOrder added
  api/v2-deprecated-endpoint/    # listOrders deprecated
  api/v2-required-field/         # createRefund body requires reason
  api/v2-removed-response-field/ # customer removed from getOrder 200
  api/v2-changed-type/           # totalCents integer to number
  api/v2-enum-changes/           # status: refunded removed, cancelled added
  api/v2-security-changed/       # getOrder needs OAuth
  api/v2-renamed-path/           # /orders/{orderId} moved to /v2/orders/{orderId}, same operationIds
  api/v2-renamed-operation/      # listOrders renamed searchOrders, same path
  api/v2-unbound-change/         # breaking change on an operation no tool binds
  api/invalid/                   # broken $ref, duplicate operationId, Swagger 2.0
```

- `api/v1` describes the same `orders` API that `mcp/healthy` serves, so `api-bindings.yaml` binds its four tools.
- Recorded responses are realistic, with obviously fake values, per the `test` skill. Phase 1 doesn't read them; they back `PIPELINE` tests.

## Steps

Steps 1 to 5 are phase 1, as epic `epic/spec-diff`.

1. Add `@apidevtools/swagger-parser` and build `api/v1`, `api/invalid` and `loadSpec` — `v1` loads, each `invalid` spec fails with `InvalidSpec`.
2. Define `ToolBindingsSchema` and `api/v1/api-bindings.yaml` — the bindings load and every operation exists in `v1`.
3. Build the problem `api/v2-*` fixtures, in parallel with step 2.
4. Build operation matching and the diff rules — `v1` against itself yields zero spec changes and each `v2-*` fixture yields exactly its spec changes.
5. Build `runSpecDiff` with tool bindings and `renderChangeReport` — each breaking change on a bound operation lists its tools, `v2-unbound-change` lists none.
6. Add the model step that pairs an `operation-removed` with an `operation-added` as `operation-renamed` (phase 2) — `v2-renamed-operation` yields one `operation-renamed`, the model sees the rule changes but can't change or remove them, and a failed model call keeps the rule changes.
7. Fetch the new spec from a URL or repo path in `server.yaml` on a schedule (phase 3) — an unchanged spec yields no report.

## Open questions

- Is a new response enum value breaking? Agents and generated clients that switch on every value fail on it. Additive for now. — decide with `PIPELINE`, before step 4.
- Should the spec diff run the diff rules on recorded responses too, to catch an API that drifted from its own spec? — after step 5.
- Does `PIPELINE` replace `api-snapshot.yaml` itself, or does a person approve it first, as with `tool-snapshot.yaml`? — decide with `PIPELINE`.
