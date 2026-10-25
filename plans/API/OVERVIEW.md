# API

The API area watches the APIs our MCP servers wrap. The spec agent compares a new API spec with the spec snapshot, then reports findings: what changed, which MCP tools it affects, what to do and how urgent it is. Findings have the same shape as `MCP` findings, so `CODE-FACTORY` consumes both the same way.

## Goal

- One spec agent run turns the spec snapshot, a new API spec and the tool bindings into a spec report.
- Every breaking change on a bound operation is reported as a finding with the tools it affects. None is missed.
- Every new operation is reported, with a suggestion for how the MCP server should expose it.
- Each finding is actionable alone: a target, evidence, a suggestion and an urgency.
- An unchanged spec produces zero findings.

## Scope

- In: loading and validating OpenAPI 3.0 and 3.1 specs, tool bindings, the spec agent (orchestrator and analysers), the spec report, fixtures for all of them.
- Out: changing MCP server code — the spec agent only flags issues and suggests changes. Writing the change belongs to [`CODE-FACTORY`](../CODE-FACTORY/OVERVIEW.md), which consumes the spec report alongside the adapt report.
- Out: Swagger 2.0 and non-OpenAPI specs (GraphQL, gRPC) — no server needs them yet.
- Out: changing the API — we only read its spec. The MCP server adapts to the API, never the other way round.
- Out: how agents use the MCP server — belongs to `MCP`.

## Design

```
  api-snapshot.yaml   new openapi.yaml   api-bindings.yaml   tools/list
     (before)            (after)                              + changelog, recorded responses (optional)
         └──────────────────┴───────────────┴──────────────────┘
                                   │
                                   ▼
                     orchestrator ── computes the spec delta once
                    ┌──────────────┼──────────────┐
                analyser       analyser         ...   (run in parallel)
                    └──────────────┼──────────────┘
                                   ▼
                merge, dedupe, rank ──► spec report (JSON + Markdown)
                                   │
                  adapt report ────┴──► CODE-FACTORY
```

- The spec agent runs when a new spec arrives, on a schedule or on demand. It never calls the API.
- `before` is the spec snapshot: `api-snapshot.yaml` next to `server.yaml`, the last spec the MCP server was updated against. If the new spec is canonically equal to it, the orchestrator returns an empty spec report without running any analyser.
- The orchestrator loads and validates all inputs into one `SpecContext`, then computes the shared `SpecDelta`: matched, added and removed operations, and for each matched operation the differences in parameters, request body, responses and security. Analysers read the delta and don't re-diff the specs. The delta plays the role `Signals` plays in `MCP`.
- **Operations are matched by `operationId`**, falling back to the operation key (method and path) when either side has no `operationId`. Path parameter names are ignored: `GET /orders/{id}` matches `GET /orders/{orderId}`.
- **Direction decides what breaks.** Narrowing what the API accepts (a new required parameter, a removed request enum value) or what it returns (a removed response field) is breaking. Widening is not.
- **Response enums are the exception.** An added response enum value is breaking: MCP servers mirror enums in their own schemas (`ORDER_STATUSES` in `mcp/healthy`), so a value they don't know fails validation. A removed response enum value is not breaking, but the server's enum and tool descriptions should drop it.
- Each finding on an operation names the tools bound to it in its evidence. A breaking change on an unbound operation is still reported, at lower urgency.
- Orchestration works as in `MCP`: `appliesTo` and `skipped`, hybrid analysers running rules and a model step as separate processes, model output validated with one repair call and dead-lettered on failure, and deterministic merge. See [MCP design](../MCP/OVERVIEW.md#design).

## Shared with MCP

Both areas emit the same findings, so the finding types and the orchestration parts that don't depend on the inputs move out of `src/mcp/` into `src/shared/`, imported through `src/shared/index.ts`:

- `Finding`, `Evidence`, `Urgency`, `FindingCategory` and their schemas, `findingId`, canonical JSON, `Clock`.
- The model step and the dead letter queue from `MCP` phase 3.
- Merge, dedupe and rank.

Each area keeps its own context, analyser names and report type. `Finding.analyser` becomes `string` in `src/shared/`, and each area's report schema narrows it to that area's `AnalyserName`. `CODE-FACTORY` reads `findings` from either report.

## Analysers

Each analyser is one subagent of the orchestrator. Method: `Rules`, `LLM`, or both.

### Compatibility

| Analyser | Looks for | Method | Phase |
|---|---|---|---|
| `removed-operations` | Operations in the spec snapshot but not in the new spec | Rules | 1 |
| `breaking-requests` | Parameters or request body fields removed, newly required, changed type, or with an enum value removed | Rules | 1 |
| `breaking-responses` | Response fields removed or changed type, response statuses removed, response enum values added | Rules | 1 |
| `auth-changes` | Security requirements or schemes changed on an operation, or `servers` URLs changed | Rules | 1 |
| `deprecated-operations` | Operations newly marked `deprecated`, with any sunset date from `x-sunset` | Rules | 1 |
| `renamed-operations` | A removed and an added operation that are the same operation renamed. Rules pair candidates by method and path shape in phase 1, the model step confirms and words the suggestion in phase 2 | Rules + LLM | 1 |
| `changelog-review` | Applies only when a changelog is given. Breaking behaviour the spec doesn't show: new rate limits, changed defaults, changed meaning of a field | LLM | 2 |
| `spec-drift` | Applies only when recorded responses are given. Responses that no longer match the new spec | Rules | 3 |

### Coverage

| Analyser | Looks for | Method | Phase |
|---|---|---|---|
| `new-operations` | Operations added since the spec snapshot. Rules list them in phase 1, the model step suggests a new task-shaped tool or an existing tool to extend in phase 2 | Rules + LLM | 1 |
| `new-fields` | New optional parameters, request fields, response fields or request enum values on bound operations that a tool could expose, and removed response enum values a tool should drop. Rules in phase 1, the model step judges which are worth exposing in phase 2 | Rules + LLM | 1 |

## Urgency

Same levels as [MCP urgency](../MCP/OVERVIEW.md#urgency), applied to spec changes:

| Urgency | Meaning |
|---|---|
| `critical` | A bound operation is removed, renamed, or breaks its requests, responses or auth: tool calls fail now |
| `high` | A breaking change the changelog announces but the spec doesn't show, or a bound operation deprecated with a sunset within 30 days |
| `medium` | A bound operation deprecated with no near sunset, a breaking change on an unbound operation, spec drift |
| `low` | New operations, new fields and request enum values, and removed response enum values |

## Types

```ts
type FindingCategory = 'optimisation' | 'security' | 'compatibility' | 'coverage'; // shared, extended
// shared Finding: target.kind gains 'operation', Evidence.source gains 'spec' | 'changelog' | 'responses'

type HttpMethod = 'get' | 'put' | 'post' | 'delete' | 'patch' | 'head' | 'options' | 'trace';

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

type RecordedResponse = { operation: string; status: number; body: unknown };

type SpecContext = {
  before: ApiSpec;            // spec snapshot
  after: ApiSpec;
  bindings: ToolBindings;
  tools: Tool[];              // from tools/list, MCP SDK type
  changelog?: string;
  responses?: RecordedResponse[];
};

type FieldChange = {
  location: string;           // JSON pointer in `after`, or in `before` for removals
  change: 'removed' | 'added' | 'required' | 'optional' | 'type-changed' | 'enum-removed' | 'enum-added';
  before?: string;            // canonical JSON
  after?: string;
};
type OperationDelta = {
  operation: Operation;       // as in `after`
  previous: Operation;        // as in `before`
  parameters: FieldChange[];
  requestBody: FieldChange[];
  responses: FieldChange[];   // includes removed and added statuses
  security: FieldChange[];
  deprecated: boolean;        // newly deprecated
  tools: string[];            // bound tools, sorted
};
type SpecDelta = {
  matched: OperationDelta[];  // only operations with at least one difference
  added: Operation[];
  removed: (Operation & { tools: string[] })[];
  servers: FieldChange[];
};

type SpecReport = {
  server: string;
  generatedAt: string;
  spec: { title: string; before: string; after: string }; // info.version of each spec
  findings: Finding[];        // shared type
  skipped: { analyser: ApiAnalyserName; reason: string }[];
};
```

Example finding, as rendered in the Markdown report:

```md
### critical · `breaking-requests` · operation `createRefund`
Body field `reason` is now required. `create_refund` doesn't send it.
- spec `/paths/~1orders~1{orderId}~1refunds/post/requestBody/content/application~1json/schema/required`: `["amountCents"]` → `["amountCents","reason"]`
- api-bindings.yaml: `create_refund` calls `createRefund`
Suggestion: add a required `reason` parameter to `create_refund` and pass it through.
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
`api-bindings.yaml` next to `server.yaml`, validated by `ToolBindingsSchema`. Lists which operations each MCP tool calls. Written by hand for now. `CODE-FACTORY` keeps it in sync once it writes tools.

```yaml
bindings:
  - tool: get_order
    operations: [getOrder]
  - tool: create_refund
    operations: [getOrder, createRefund]
```

### `runSpecAgent`
Runs the enabled analysers over one spec context and returns the merged spec report.

| | |
|---|---|
| Input | `(ctx: SpecContext, deps: { analysers: SpecAnalyser[]; clock: Clock })`. `model: BaseChatModel` joins `deps` in phase 2, with the first analyser that calls a model |
| Output | `Promise<SpecReport>` |
| Errors | `InvalidBindings` — a binding names an operation that isn't in `before`, or a tool that isn't in `tools`. An analyser that throws, doesn't apply or returns an invalid finding lands in `skipped` and never fails the run |
| Side effects | None in phase 1. From phase 2: LLM call — model from `config.models.analyser`, via OpenRouter, only for analysers with an LLM step |

### `SpecAnalyser`
The interface every API analyser implements. Adding an analyser means adding one file under `src/api/analysers/` and its fixtures.

```ts
type SpecAnalyser = {
  name: ApiAnalyserName;
  category: 'compatibility' | 'coverage';
  appliesTo(ctx: SpecContext): boolean;
  analyse(ctx: SpecContext, delta: SpecDelta, deps: AnalyserDeps): Promise<Finding[]>;
};
```

### `renderSpecReport`
Renders a spec report as Markdown, findings grouped by urgency, in the same format as [`renderReport`](../MCP/OVERVIEW.md#renderreport).

| | |
|---|---|
| Input | `SpecReport` |
| Output | `string` |
| Errors | None |
| Side effects | None |

## Fixtures

Each analyser needs one problem fixture and must stay silent on `api/v1` diffed with itself. Every `v2-*` spec is a copy of `v1` with one change.

```
fixtures/
  api/v1/                        # baseline orders API: getOrder, listOrders, createRefund, deleteOrder
                                 #   openapi.yaml, api-bindings.yaml for mcp/healthy, recorded responses
  api/v2-removed-endpoint/       # deleteOrder removed
  api/v2-required-field/         # createRefund body requires reason
  api/v2-removed-response-field/ # customer removed from getOrder 200
  api/v2-changed-type/           # totalCents integer to number
  api/v2-enum-changes/           # status: refunded removed, cancelled added
  api/v2-auth-changed/           # getOrder needs OAuth
  api/v2-deprecated-endpoint/    # listOrders deprecated, x-sunset in 20 days
  api/v2-renamed-operation/      # listOrders renamed searchOrders, same path
  api/v2-added-endpoint/         # cancelOrder added
  api/v2-new-field/              # optional currency filter on listOrders
  api/v2-unbound-change/         # breaking change on an operation no tool binds
  api/v2-changelog-only/         # spec unchanged except info.version, changelog.md lowers the rate limit
  api/v2-drifted-responses/      # spec unchanged, recorded getOrder responses lack customer
  api/invalid/                   # broken $ref, duplicate operationId, Swagger 2.0
  llm/<analyser>-valid.json
  llm/<analyser>-malformed.json
```

- `api/v1` describes the same `orders` API that `mcp/healthy` serves, so `api-bindings.yaml` binds its four tools.
- Recorded responses are realistic, with obviously fake values, per the `test` skill.
- LLM fixtures follow the same demo-response exception as `MCP`.

## Steps

1. Move the shared finding types and helpers to `src/shared/`, with `MCP` importing them from there — `MCP` tests pass unchanged.
2. Add `@apidevtools/swagger-parser` and build `api/v1`, `api/invalid` and `loadSpec` — `v1` loads, each `invalid` spec fails with `InvalidSpec`.
3. Define `ToolBindingsSchema` and `api/v1/api-bindings.yaml` — every binding resolves against `v1` and `mcp/healthy`.
4. Build the problem `api/v2-*` fixtures, in parallel with step 3.
5. Build `runSpecAgent`, `SpecDelta`, `renderSpecReport` and the phase 1 analysers, as epic `epic/spec-agent` — `v1` against itself yields zero findings and each phase 1 fixture yields exactly its finding.
6. Add the phase 2 model steps and `changelog-review`, reusing the shared model step — a failed model step is dead-lettered and its rule findings stay.
7. Build `spec-drift`, and fetch new specs from a URL or repo path in `server.yaml` on a schedule (phase 3) — an unchanged spec yields an empty report.

## Open questions

- Is `src/shared/` the right home for the finding types, given `CLAUDE.md` allows imports only through an area's public entry point? Or does `API` import them from `src/mcp/index.ts`? — decide before step 1.
- Does `CODE-FACTORY` replace `api-snapshot.yaml` itself, or does a person approve it first, as with `tool-snapshot.yaml`? — decide with `CODE-FACTORY`.
