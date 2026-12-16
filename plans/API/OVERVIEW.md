# API

The API area watches the APIs our MCP servers wrap. The company hiring us owns the API, so we read it from the inside: collectors gather the spec at its source, probe the sandbox and production, and read the gateway logs. The spec agent's analysers turn those observations into findings: what changed, which MCP tools it affects, what to do and how urgent it is. Findings have the same shape as `MCP` findings, so `CODE-FACTORY` consumes both the same way.

## Goal

- Every change to the API reaches the spec agent, whether or not the spec says so: from the spec in CI, from probes, or from gateway logs.
- One spec agent run turns the spec snapshot, the observations and the tool bindings into a spec report.
- Every breaking change on a bound operation is reported as a finding with the tools it affects. None is missed.
- Every new operation is reported, with a suggestion for how the MCP server should expose it.
- Each finding is actionable alone: a target, evidence, a suggestion and an urgency.
- **Collectors never cost the company money or rate limit.** Probes use a dedicated probe key the gateway exempts, production probes only use safe methods within a daily budget, and every probe request is tagged.
- No observation stores response values, credentials or caller identities. Only shapes, statuses, headers and counts.
- An unchanged API produces zero findings.

## Scope

- In: collectors (spec at source, sandbox probe, production probe, gateway logs), the observation log, loading and validating OpenAPI 3.0 and 3.1 specs, tool bindings, the spec agent (orchestrator and analysers), the spec report, fixtures for all of them.
- Out: changing MCP server code — the spec agent only flags issues and suggests changes. Writing the change belongs to `CODE-FACTORY`, which consumes the spec report alongside the adapt report, run by `PIPELINE`.
- Out: changing the API — we read it and probe it, never change it. The MCP server adapts to the API, never the other way round.
- Out: probing APIs the company doesn't own — collectors rely on the company's sandbox, probe key and logs.
- Out: discovering endpoints by guessing paths — new endpoints come from the spec, probes of known operations, and gateway logs.
- Out: Swagger 2.0 and non-OpenAPI specs (GraphQL, gRPC) — no server needs them yet.
- Out: how agents use the MCP server — belongs to `MCP`.

## Design

```
 company API repo (CI) ──► spec collector ───────┐
 spec URL (ETag poll) ───► spec collector ───────┤
 sandbox / staging ──────► sandbox probe ────────┼──► observation log (JSONL)
 production (safe only) ─► production probe ─────┤            │
 gateway access logs ────► gateway collector ────┘            │
                                                              ▼
   api-snapshot.yaml + observations + api-bindings.yaml + tools/list
                                   │
                                   ▼
             orchestrator ── computes the spec delta and observation signals once
            ┌──────────────┼──────────────┐
        analyser       analyser         ...   (run in parallel)
            └──────────────┼──────────────┘
                           ▼
        merge, dedupe, rank ──► spec report (JSON + Markdown)
                           │
          adapt report ────┴──► CODE-FACTORY
```

- **Collectors are the only part that touches the API.** Analysers read observations and never make a request, so every analyser test runs on fixtures.
- Collectors run on a schedule or, for the spec collector, from the company's CI on every API change. Each collector is enabled per server in `api.yaml` and fails alone: one broken collector never stops the others.
- `before` is the spec snapshot: `api-snapshot.yaml` next to `server.yaml`, the last spec the MCP server was updated against. `after` is the newest spec observation.
- The orchestrator loads and validates all inputs into one `SpecContext`, then computes the shared `SpecDelta` (spec against spec) and `ObservationSignals` (probes and traffic against the newest spec). Analysers read both and never re-diff the specs or re-scan the observation log. They play the role `Signals` plays in `MCP`.
- If the spec delta is empty, no observation signal disagrees with the newest spec and no changelog is given, the orchestrator returns an empty spec report without running any analyser. A changelog alone can announce a break, so it always runs them. A signal disagrees when a probe shows a status the spec doesn't list, a shape change, or `Deprecation` or `Sunset` headers on an operation the spec doesn't mark deprecated, or when traffic matches no operation.
- **Observation signals** keep only the newest probe per operation and collector. A `304` or status `0` keeps the previous probe's status and shape; a `304` still gives the new headers. A probe of an operation the newest spec lacks gives no signal: the spec delta covers it. Traffic is summed over the last `signals.trafficWindowHours` before the run.
- Probe shapes are compared with the documented response schema, by status (exact, then range such as `4XX`, then `default`) and JSON media type, using the spec delta's `FieldChange` locations. A missing field counts only when the schema requires it; an undocumented field is `added` unless `additionalProperties` allows it. `oneOf` and `anyOf` with no `type` of their own aren't checked.
- **`ResponseShape` has no unions.** Array items whose types conflict keep the first item's shape, so `shape` gets no change for them. Revisit if `spec-drift` misses real drift.
- **Operations are matched by `operationId` first**, then the rest by operation key (method and path), so an operation renamed in place is matched, not removed and added. Path parameter names are ignored: `GET /orders/{id}` matches `GET /orders/{orderId}`.
- **Direction decides what breaks.** Narrowing what the API accepts (a new required parameter, a removed request enum value) or what it returns (a removed response field) is breaking. Widening is not.
- **Response enums are the exception.** An added response enum value is breaking: MCP servers mirror enums in their own schemas (`ORDER_STATUSES` in `mcp/healthy`), so a value they don't know fails validation. A removed response enum value is not breaking, but the server's enum and tool descriptions should drop it.
- Each finding on an operation names the tools bound to it in its evidence. A breaking change on an unbound operation is still reported, at lower urgency.
- **Every tunable value lives in [`config/spec.yaml`](../../config/spec.yaml)**: each analyser's thresholds and confidences, plus the model and report limits. See [Spec settings](#spec-settings).
- Orchestration works as in `MCP`: `appliesTo` and `skipped`, hybrid analysers running rules and a model step as separate processes, model output validated with one repair call and dead-lettered on failure, and deterministic merge. See [MCP design](../MCP/OVERVIEW.md#design).

## Collectors

| Collector | Reads | Observes | Cost to the company | Phase |
|---|---|---|---|---|
| `spec-source` | The spec file in the company's API repo, from a CI step on every PR and deploy. Falls back to polling the published spec URL with `If-None-Match` | A new spec, with the commit or ETag it came from | None: no API calls. A poll is usually a `304` | 0 |
| `sandbox-probe` | The sandbox or staging base URL, with the probe key | Every operation called once with values from the spec's examples, writes included, safe methods first and deletes last, at most `maxCallsPerRun`: status, response shape, `Content-Type`, `Deprecation`, `Sunset` and `ETag` headers. Unreachable is status `0` | None: sandbox, exempt probe key | 0 |
| `production-probe` | The production base URL, with the probe key | Allowed safe operations (`GET`, `HEAD`, checked against the spec) only, with `If-None-Match` from the last `ETag` in the log: status, response shape, headers. `dailyBudget` is counted from the log per UTC day | A few calls a day within `dailyBudget`, exempt from billing and rate limits | 0 |
| `gateway-logs` | The company's gateway access logs, exported as JSONL | Traffic per method, path and status per complete UTC hour, including paths not in the spec, with id-like segments collapsed to `{}`. Probe traffic is dropped when the gateway logs `X-Probe`, so companies should log it and set `gateway.fields.probe` | None: logs they already keep | 0 |

- **The probe key** is a dedicated credential the company issues for us: read and write in the sandbox, read only in production, exempt from billing and rate limits at their gateway. Both probes use it; it isn't a collector itself. `api.yaml` names the environment variable that holds it, never the value.
- Every probe request carries `X-Probe: self-maintaining-mcp`, so the company can filter probes out of analytics, and the gateway collector drops tagged traffic.
- Response shapes keep field names and types, never values. Gateway traffic keeps method, templated path, status, counts and latency; query strings, IPs and caller identities are dropped.
- Probes never guess paths. They only call operations in the newest spec.

## Shared with MCP

Both areas emit the same findings, so the finding types and the orchestration parts that don't depend on the inputs live in `src/shared/`, imported through `src/shared/index.ts`:

- `Finding`, `Evidence`, `Urgency`, `FindingCategory` and their schemas, `findingId`, canonical JSON, `Clock`, `TimestampSchema` and the redaction rules.
- The model step's call and repair loop, `requestModelFindings`, the prompt builder `buildAnalyserPrompt`, and the dead letter queue. Each area words its own data and output rules, and checks its own allowed targets. **Only `API` checks that a model finding's urgency is one its prompt lists** (`AnalyserPrompt.urgencies`); whether `MCP` does too is decided in [ticket 65](../../tickets/mcp/ticket-65-model-step-urgencies.md).
- The model factory, `createModel` and `AgentConfig`.
- `mergeFindings`: merge by id, relate findings on the same target, sort by urgency, confidence and id. `runAdapt` and `runSpecAgent` both call it.

Each area keeps its own context, analyser names and report type. `Finding.analyser` is `string` in `src/shared/`. Each area narrows it with `findingSchema(AnalyserNameSchema)` and `ruleFindingSchema(AnalyserNameSchema)`, as `src/mcp/finding.ts` and `src/api/finding.ts` do. The shared finding covers both areas: categories `compatibility` and `coverage`, target `operation`, and evidence from `spec`, `probe`, `traffic` and `changelog`. An `MCP` analyser's `category` is `optimisation` or `security`. `CODE-FACTORY` reads `findings` from either report.

## Analysers

Each analyser is one subagent of the orchestrator. Method: `Rules`, `LLM`, or both.

### Compatibility

| Analyser | Looks for | Method | Phase |
|---|---|---|---|
| `removed-operations` | Operations in the spec snapshot but not in the new spec | Rules | 1 |
| `breaking-requests` | Parameters or request body fields removed, newly required, changed type, or with an enum value removed | Rules | 1 |
| `breaking-responses` | Response fields removed or changed type, response statuses removed, response enum values added | Rules | 1 |
| `auth-changes` | Security requirements or schemes changed on an operation, or `servers` URLs removed | Rules | 1 |
| `deprecated-operations` | Operations newly marked `deprecated`, with any sunset date from `x-sunset` | Rules | 1 |
| `renamed-operations` | A matched operation whose `operationId` changed, a matched operation that moved to a new method or path with its `operationId` kept, and a removed and an added operation that are the same operation renamed. Rules pair candidates by method and path shape in phase 1, the model step confirms and words the suggestion in phase 2 | Rules + LLM | 1 |
| `spec-drift` | Probe responses whose status or shape the newest spec doesn't describe: missing fields, extra fields, changed types, undocumented statuses. One finding per operation from `ProbeSignal`s, every drifted field as `probe` evidence. A missing field, changed type or undocumented status is `boundUrgency` or `unboundUrgency`; only extra fields is `extraFieldUrgency`. An unreachable probe is never drift | Rules | 2 |
| `deprecation-headers` | `Deprecation` or `Sunset` headers on probe responses for operations the spec doesn't mark deprecated. One finding per operation from `ProbeSignal`s, each header as `probe` evidence with its date. `Sunset` is an HTTP date (RFC 8594), `Deprecation` an HTTP date or `@<epoch>` (RFC 9745); an unparseable header is reported without a date. A sunset within `sunsetWithinDays`, or passed, on a bound operation is `nearSunsetUrgency`, anything else `urgency`. An operation the spec marks deprecated is left to `deprecated-operations` | Rules | 2 |
| `changelog-review` | Applies only when a changelog is given. Breaking behaviour the spec doesn't show: new rate limits, changed defaults, changed meaning of a field. Model-only: the model reads the changelog, cut to `changelogChars`, as one data block, with the spec delta and the bound operations. It targets an operation in the new spec, or the server for a change to the whole API. `high` on a bound operation or the whole API, `medium` otherwise | LLM | 2 |

### Coverage

| Analyser | Looks for | Method | Phase |
|---|---|---|---|
| `new-operations` | Operations added since the spec snapshot. Rules list them in phase 1, the model step suggests a new task-shaped tool or an existing tool to extend, by name, in phase 2 | Rules + LLM | 1 |
| `new-fields` | New optional parameters, request fields, response fields or request enum values on bound operations that a tool could expose, and removed response enum values a tool should drop. Rules in phase 1, the model step says which are worth exposing on which tool and which to skip in phase 2 | Rules + LLM | 1 |
| `undocumented-operations` | Gateway traffic for method and path pairs no spec operation matches: endpoints live before they're documented. Rules report each `TrafficSignal` with no `operation`, at least `minCalls` calls and one `2xx`, on target `<METHOD> <path>` with `traffic` evidence; only `4xx` is clients guessing. The model step sees each path with its documented neighbours and the tools, and says what it likely does and which tool should cover it once the spec documents it | Rules + LLM | 2 |

## Urgency

Same levels as [MCP urgency](../MCP/OVERVIEW.md#urgency), applied to API changes:

| Urgency | Meaning |
|---|---|
| `critical` | A bound operation is removed, renamed, moved, or breaks its requests, responses or auth: tool calls fail now |
| `high` | A breaking change the spec doesn't show (spec drift on a bound operation, a changelog announcement), or a bound operation deprecated with a sunset within 30 days |
| `medium` | A bound operation deprecated with no near sunset, a breaking change on an unbound operation |
| `low` | New operations, undocumented operations, new fields and request enum values, and removed response enum values |

## Types

```ts
type FindingCategory = 'optimisation' | 'security' | 'compatibility' | 'coverage'; // shared, extended
// shared Finding: target.kind gains 'operation', Evidence.source gains 'spec' | 'probe' | 'traffic' | 'changelog'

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

type ApiSourceConfig = {      // api.yaml, next to server.yaml
  probeTag: string;           // sent as X-Probe on every probe request
  spec?: { url?: string };    // polled when CI doesn't push specs
  sandbox?: { baseUrl: string; probeKeyEnv: string; maxCallsPerRun: number };
  production?: { baseUrl: string; probeKeyEnv: string; operations: string[]; dailyBudget: number };
  gateway?: { fields: GatewayFieldMap };  // where each field sits in one log line
};
type GatewayFieldMap = { ts: string; method: string; path: string; status: string; durationMs: string; probe?: string }; // dotted paths; probe: where the gateway logs X-Probe

type ResponseShape =
  | { type: 'object'; properties: Record<string, ResponseShape> }
  | { type: 'array'; items?: ResponseShape }   // items unset for an empty array
  | { type: 'string' | 'integer' | 'number' | 'boolean' | 'null' };

type SpecObservation = {
  kind: 'spec';
  collector: 'spec-source';
  collectedAt: string;
  origin: 'ci' | 'url';
  ref: string;                // commit SHA or ETag
  spec: string;               // the spec text, as committed
};
type ProbeObservation = {
  kind: 'probe';
  collector: 'sandbox-probe' | 'production-probe';
  collectedAt: string;
  operation: string;          // operationId, else operation key
  status: number;             // 304 when a conditional request found nothing new, 0 when no response came back
  durationMs: number;
  headers: { contentType?: string; deprecation?: string; etag?: string; sunset?: string }; // etag: the next conditional request's If-None-Match
  shape?: ResponseShape;      // unset for 304, 204 and non-JSON bodies
};
type TrafficObservation = {
  kind: 'traffic';
  collector: 'gateway-logs';
  hour: string;               // ISO 8601, start of the hour
  method: HttpMethod;
  path: string;               // matched spec path, else the raw path with id-like segments replaced by {}
  operation?: string;         // unset when no spec operation matches
  status: number;
  count: number;
  p95Ms: number;
};
type Observation = SpecObservation | ProbeObservation | TrafficObservation;

type CollectorName = 'spec-source' | 'sandbox-probe' | 'production-probe' | 'gateway-logs';
type CollectorDeps = {
  clock: Clock;
  fetch: typeof fetch;
  probeKeys: ReadonlyMap<string, string>; // probeKeyEnv name to value, read at the entry point
  observations: Observation[];            // the log so far: last ETags, today's budget, last gateway hour
  spec?: ApiSpec;                         // newest spec observation, loaded
};
type Skipped = { reason: 'no example' | 'over budget' | 'unreadable'; subject: string }; // an operation, or a gateway log line
type CollectorResult = { observations: Observation[]; skipped: Skipped[] };
type Collector = {
  name: CollectorName;
  appliesTo(config: ApiSourceConfig): boolean;
  collect(config: ApiSourceConfig, deps: CollectorDeps): Promise<CollectorResult>;
};

type ToolBinding = { tool: string; operations: string[] }; // operationId or operation key
type ToolBindings = { bindings: ToolBinding[] };           // api-bindings.yaml

type SpecContext = {
  server: string;
  before: ApiSpec;            // spec snapshot
  after: ApiSpec;             // newest spec observation
  observations: Observation[];
  bindings: ToolBindings;
  tools: Tool[];              // from tools/list, MCP SDK type
  changelog?: string;
};

type FieldChange = {
  location: string;           // JSON pointer in `after`, or in `before` for removals; parameters use `<operation>/parameters/<in>/<name>`, which stays stable when a parameter is added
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
  deadLetters: { analyser: ApiAnalyserName; method: 'model'; id: string; reason: string }[]; // failed model steps, sorted by analyser. A failed rules step lands in skipped
};

type SpecSettings = {         // config/spec.yaml, parsed by parseSpecSettings
  analysers: Record<ApiAnalyserName, { enabled: boolean; confidence: number } & Record<string, number | Urgency>>; // each section's own thresholds and phase 2 urgencies
  model: AdaptSettings['model'];
  signals: { trafficWindowHours: number }; // default 168
  report: { deadLetterOutputChars: number; redaction: SecretRules }; // redaction: the secret-exposure rules applied to dead letter output
};

type ProbeSignal = {
  operation: string;          // operationId, else operation key, as probed
  collector: 'sandbox-probe' | 'production-probe';
  lastSeen: string;           // the newest answered probe
  status: number;             // a 304 keeps the previous status
  documentedStatus: boolean;  // the newest spec lists the status
  shape: FieldChange[];       // against the documented response schema; empty when it matches
  deprecation?: string;       // headers of the newest answered probe
  sunset?: string;
};
type TrafficSignal = {
  method: HttpMethod;
  path: string;
  operation?: string;         // matched against the newest spec; unset when none matches
  count: number;
  statuses: Record<string, number>;
  firstSeen: string;          // hours, within signals.trafficWindowHours
  lastSeen: string;
};
type ObservationSignals = { probes: ProbeSignal[]; traffic: TrafficSignal[] }; // probes sorted by operation and collector, traffic by path and method
```

`computeObservationSignals(ctx, { now, trafficWindowHours })` builds them, and `signalsDisagree(signals, spec)` says whether any disagrees with the spec.

Example finding, as rendered in the Markdown report:

```md
### critical · `breaking-requests` · operation `createRefund`
Body field `reason` is now required. `create_refund` doesn't send it.
- spec `/paths/~1orders~1{orderId}~1refunds/post/requestBody/content/application~1json/schema/properties/reason`: added, required
- config `api-bindings.yaml`: `create_refund` calls `createRefund`
Suggestion: add a required `reason` parameter to `create_refund` and pass it through.
```

## Contracts

### Source config
`api.yaml` in the [server folder](../PIPELINE/OVERVIEW.md#server-folder), validated by `ApiSourceConfigSchema`. Says which collectors run for one server and where they read from. Holds no secrets: probe keys are named by environment variable and read at the entry point.

```yaml
probeTag: self-maintaining-mcp
spec:
  url: https://api.orders.example.test/openapi.yaml
sandbox:
  baseUrl: https://sandbox.orders.example.test/v1
  probeKeyEnv: ORDERS_SANDBOX_PROBE_KEY
  maxCallsPerRun: 50
production:
  baseUrl: https://api.orders.example.test/v1
  probeKeyEnv: ORDERS_PROBE_KEY
  operations: [getOrder, listOrders]
  dailyBudget: 20
gateway:
  fields: { ts: timestamp, method: request.method, path: request.uri, status: response.status, durationMs: latencies.request }
```

### Observation log
JSONL, one `Observation` per line, validated by `ObservationSchema`. Written by `runCollectors`, read by `runSpecAgent`.

### `runCollectors`
Runs the enabled collectors for one server and writes their observations to the observation log.

| | |
|---|---|
| Input | `(config: ApiSourceConfig, deps: Omit<CollectorDeps, 'spec'> & { collectors: Collector[]; sink: ObservationSink })`. `spec-source` runs first; the rest get the newest spec observation, loaded, as `spec` |
| Output | `Promise<{ collected: Record<CollectorName, number>; skipped: (Skipped & { collector: CollectorName })[]; failed: { collector: CollectorName; reason: string }[] }>` |
| Errors | A collector that throws lands in `failed` and the others still run. When the newest spec observation doesn't load, every collector but `spec-source` lands in `failed`. Only a `sink` write failure rejects |
| Side effects | HTTP requests from the probe and spec URL collectors, tagged with `probeTag`; reads the gateway log file; writes observations to `sink` |

### `collect`
The CLI that runs collection for one server, on a schedule we own. Part of the [PIPELINE CLI](../PIPELINE/OVERVIEW.md#cli).

| | |
|---|---|
| Input | `npx self-maintaining-mcp collect --server <dir> [--gateway-log <access.jsonl>]`, with each `probeKeyEnv` set in the environment. Reads the folder's `api.yaml` and appends to its `observations.jsonl` |
| Output | New observations appended to the folder's `observations.jsonl`, the `runCollectors` summary as JSON on stdout. Exit code `0`, or `1` when a collector failed |
| Errors | Exit code `1` naming the file when `api.yaml` or the observation log can't be read or doesn't parse. A missing log starts a new one. Exit code `2` with usage for missing or unknown flags, or `--server` with `--config` or `--log` |
| Side effects | Those of `runCollectors`. The only code that reads `process.env` (through `src/bin.ts`) |

### `collect-spec`
The CLI the company's CI runs on every PR and deploy to their API repo.

| | |
|---|---|
| Input | `npx self-maintaining-mcp collect-spec --spec <path> --ref <sha> --out <observations.jsonl>` |
| Output | One `SpecObservation` appended to `--out`, exit code `0` |
| Errors | Exit code `1` with the `InvalidSpec` reason when the spec doesn't load, or naming the path when `--spec` can't be read or `--out` can't be written. Exit code `2` with usage for missing or unknown flags |
| Side effects | Appends to `--out`. Never calls the API |

### `loadSpec`
Parses and validates one OpenAPI spec and resolves its `$ref`s.

| | |
|---|---|
| Input | `(text: string)` — YAML or JSON |
| Output | `Promise<ApiSpec>` |
| Errors | `InvalidSpec` — not a YAML or JSON object, not OpenAPI 3.0 or 3.1, an external `$ref`, fails schema validation, a `$ref` that doesn't resolve, a duplicate `operationId`, or two operations with the same operation key |
| Side effects | None. External `$ref`s (other files, URLs) are refused, not fetched |

### Tool bindings
`api-bindings.yaml` next to `server.yaml`, validated by `ToolBindingsSchema`. Lists which operations each MCP tool calls. Written by hand for now. `CODE-FACTORY` keeps it in sync once it writes tools. `checkBindings(bindings, spec, tools)` resolves each binding against the spec snapshot and the server's tools and returns each bound operation key with its tools, sorted. It throws `InvalidBindings` naming a binding whose operation or tool doesn't exist. A tool with no binding is allowed.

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
| Input | `(ctx: SpecContext, deps: { settings: SpecSettings; analysers: SpecAnalyser[]; clock: Clock; model: BaseChatModel; deadLetters: DeadLetterSink })` |
| Output | `Promise<SpecReport>` |
| Errors | `InvalidBindings` — a binding names an operation that isn't in `before`, or a tool that isn't in `tools`. An analyser with `enabled: false` lands in `skipped` with `disabled in spec.yaml`, without running. One that throws, doesn't apply or returns an invalid finding lands in `skipped` with the reason, and its model step doesn't run. A model step whose output is still invalid after one repair call, names a target outside its allowed targets or in neither spec, or whose call throws, becomes a `model` dead letter, and the analyser's rule findings stay. None of these fail the run. A `DeadLetterSink` that throws fails the run |
| Side effects | One LLM call per analyser whose model step has targets, plus at most one repair call — model built by `createModel(config, 'analyser', settings.model)` from `config.models.analyser`, via OpenRouter. Writes one dead letter per failed model step to `deadLetters`, scoped by `spec: { before, after }` |

### `SpecAnalyser`
The interface every API analyser implements. Adding an analyser means adding one file under `src/api/analysers/`, its section in `config/spec.yaml` and its fixtures.

```ts
type SpecAnalyser = {
  name: ApiAnalyserName;
  category: 'compatibility' | 'coverage';
  appliesTo(ctx: SpecContext): boolean;
  analyse(ctx: SpecContext, delta: SpecDelta, signals: ObservationSignals, deps: AnalyserDeps): Promise<Finding[]>;
  modelStep?: SpecModelStep;  // hybrid analysers only. runSpecAgent runs it, never the analyser
};
type SpecModelStep = {
  prompt: SpecAnalyserPrompt;  // src/api/prompts/<analyser>.ts, built by specAnalyserPrompt, snapshots in __snapshots__/
  input(ctx: SpecContext, delta: SpecDelta, ruleFindings: RuleFinding[], signals: ObservationSignals): Record<string, string>;  // one <data> block per key
  targets(ctx: SpecContext, delta: SpecDelta, ruleFindings: RuleFinding[]): ReadonlySet<string>;  // target names the model may use. Empty: no model call
  target?(name: string, ctx: SpecContext): Target | undefined;  // an allowed name's finding target. Default: an operation in either spec, else invalid
};
```

Model findings target an operation in either spec, unless the step's `target` resolves its names otherwise: `undocumented-operations` targets the paths its rules reported. They carry `method: 'model'` and `settings.model.findingConfidence`. `renamed-operations` runs in `confirm` mode: the model sees each pairing the rules reported, with both operations' summaries, parameters and response fields, and may only confirm one of them. A pairing it doesn't confirm keeps its rule finding. `new-operations` and `new-fields` also run in `confirm` mode: the model sees each addition the rules reported with the tools that could cover it, and its finding adds a judgement next to the rule finding, never in place of it. In every spec model step, a model finding whose target isn't in `targets()`, or whose urgency isn't one its prompt lists, is invalid output. So rename findings stay `critical` or `medium`, and coverage findings stay `low`.

### Spec settings
`config/spec.yaml`, parsed by `parseSpecSettings(text)` into `SpecSettings` with `SpecSettingsSchema`.

| | |
|---|---|
| Input | YAML text of `config/spec.yaml`. An entry point reads the file |
| Output | `SpecSettings`: `analysers`, one section per analyser with `enabled` (default `true`), `confidence` and its thresholds; `signals.trafficWindowHours` (default 168); `model`, with the same limits as `AdaptSettings` `model`; `report.deadLetterOutputChars` and `report.redaction`, the same keys as `secret-exposure` in `adapt.yaml` |
| Errors | `InvalidApiInput` — invalid YAML, or a missing, unknown or out-of-bounds key, named by its path |
| Side effects | None |

- `phase1SpecAnalysers(settings)` and `phase2SpecAnalysers(settings)` build each analyser from its section. `phase2SpecAnalysers` adds `spec-drift`, `deprecation-headers`, `undocumented-operations` and `changelog-review` to the eight phase 1 analysers; the `spec` command and the code factory's rerun use it.
- **No server override.** API findings are compatibility findings: loosening one per server hides a breaking change. Overrides wait for a company that needs one.
- Phase 1 urgencies stay in code: the [urgency table](#urgency) fixes each one. A phase 2 rule whose urgency is a choice gets an urgency key, such as `spec-drift`'s `boundUrgency`, `unboundUrgency` and `extraFieldUrgency`, or `deprecation-headers`' `nearSunsetUrgency` and `urgency`.

### `renderSpecReport`
Renders a spec report as Markdown, in the same format as [`renderReport`](../MCP/OVERVIEW.md#renderreport): `# Spec report: <server>`, a summary line (`<title> <before> → <after> · generated <generatedAt> · <n> findings (<counts>)`), findings grouped by urgency or `No findings.`, then `## Skipped` and `## Dead letters` when there are any. Both renderers share `src/shared/render-findings.ts`.

| | |
|---|---|
| Input | `SpecReport` |
| Output | `string` |
| Errors | None |
| Side effects | None |

## Fixtures

Each analyser needs one problem fixture and must stay silent on `api/v1` diffed with itself. Every `v2-*` spec is `v1` with one change, stated in its `CHANGE.md` and generated by `fixtures/api/scripts/v2.ts` (`npm run fixtures:api`). Collector tests never touch the network: probes get a fake `fetch` that serves a fixture API.

```
fixtures/
  api/v1/                        # baseline orders API: getOrder, listOrders, createRefund, deleteOrder
                                 #   openapi.yaml, api-bindings.yaml for mcp/healthy, api.yaml,
                                 #   responses/<operationId>.json: recorded sandbox responses
  api/v1-drifted/                # same spec, but recorded getOrder responses lack customer
  api/v1-deprecation-header/     # same spec, but recorded listOrders responses carry Deprecation and Sunset headers
  api/v2-removed-endpoint/       # deleteOrder removed
  api/v2-required-field/         # createRefund body requires reason
  api/v2-removed-response-field/ # customer removed from getOrder 200
  api/v2-changed-type/           # totalCents integer to number
  api/v2-enum-changes/           # Order.status: refunded removed, cancelled added
  api/v2-auth-changed/           # getOrder needs OAuth
  api/v2-deprecated-endpoint/    # listOrders deprecated, x-sunset 2026-11-15
  api/v2-renamed-operation/      # listOrders renamed searchOrders, same path
  api/v2-added-endpoint/         # cancelOrder added
  api/v2-new-field/              # optional currency filter on listOrders
  api/v2-unbound-change/         # deleteOrder needs a reason, and its own api-bindings.yaml leaves delete_order unbound
  api/v2-changelog-only/         # spec unchanged except info.version, changelog.md lowers the rate limit
  api/invalid/                   # broken $ref, duplicate operationId, Swagger 2.0
  gateway/healthy.jsonl          # a day of access logs for api/v1 traffic, probe traffic included
  gateway/undocumented-path.jsonl # adds calls to GET /orders/{}/history, which api/v1 doesn't have
  llm/<analyser>-valid.json
  llm/<analyser>-malformed.json
```

- `api/v1` describes the same `orders` API that `mcp/healthy` serves, so `api-bindings.yaml` binds its four tools.
- Recorded responses and gateway logs are realistic, with obviously fake values, per the `test` skill.
- LLM fixtures follow the same demo-response exception as `MCP`.

## Steps

Phase 0 builds the collectors, as epic `epic/api-phase-0`. Phase 1 builds the spec agent over the spec delta. Phase 2 adds the analysers that read probe and traffic observations, and the model steps.

1. Define `ApiSourceConfigSchema`, `ObservationSchema` and the observation log — [ticket](../../tickets/archive/api/ticket-01-source-config-and-observation-log.md).
2. Build `loadSpec` with `api/v1` and `api/invalid`, which the collectors need to read specs — [ticket](../../tickets/archive/api/ticket-02-load-spec.md).
3. Build the fake API that serves `api/v1` recorded responses to probe tests — [ticket](../../tickets/archive/api/ticket-03-fake-api.md).
4. Build the collectors — tickets: [`spec-source`](../../tickets/archive/api/ticket-04-spec-source-collector.md), [response shapes](../../tickets/archive/api/ticket-05-response-shape.md), [`sandbox-probe`](../../tickets/archive/api/ticket-06-sandbox-probe-collector.md), [`production-probe`](../../tickets/archive/api/ticket-07-production-probe-collector.md), [`gateway-logs`](../../tickets/archive/api/ticket-08-gateway-logs-collector.md).
5. Build `runCollectors` and check phase 0 end to end — every collector writes valid observations for `api/v1`, no probe exceeds its budget or sends an untagged request, and no observation holds a response value — [ticket](../../tickets/archive/api/ticket-09-run-collectors.md). Done: the collectors table matches what was built.
6. Phase 1, as epic `epic/api-phase-1`, created from `main` once `epic/code-factory-phase-0` has moved the shared code there — `v1` against itself yields zero findings and each phase 1 fixture yields exactly its findings:
   1. Widen the shared finding for API and share merge, dedupe and rank — [ticket](../../tickets/archive/api/ticket-10-shared-findings-for-api.md).
   2. Add tool bindings and the problem `api/v2-*` fixtures — tickets: [tool bindings](../../tickets/archive/api/ticket-11-tool-bindings.md), [fixtures](../../tickets/archive/api/ticket-12-spec-problem-fixtures.md).
   3. Build `SpecDelta` — tickets: [operations](../../tickets/archive/api/ticket-13-spec-delta-operations.md), [schema changes](../../tickets/archive/api/ticket-14-spec-delta-schemas.md).
   4. Build [`runSpecAgent`](../../tickets/archive/api/ticket-15-run-spec-agent.md) and [`renderSpecReport`](../../tickets/archive/api/ticket-16-render-spec-report.md).
   5. Build the phase 1 analysers — tickets: [`removed-operations`](../../tickets/archive/api/ticket-17-removed-operations-analyser.md), [`breaking-requests`](../../tickets/archive/api/ticket-18-breaking-requests-analyser.md), [`breaking-responses`](../../tickets/archive/api/ticket-19-breaking-responses-analyser.md), [`auth-changes`](../../tickets/archive/api/ticket-20-auth-changes-analyser.md), [`deprecated-operations`](../../tickets/archive/api/ticket-21-deprecated-operations-analyser.md), [`renamed-operations`](../../tickets/archive/api/ticket-22-renamed-operations-analyser.md), [`new-operations` and `new-fields`](../../tickets/archive/api/ticket-23-coverage-analysers.md), [moved operations](../../tickets/archive/api/ticket-25-moved-operations.md), [`new-fields` wording](../../tickets/archive/api/ticket-26-new-fields-wording.md).
   6. Check phase 1 end to end — [ticket](../../tickets/archive/api/ticket-24-phase-1-acceptance.md). Done: `phase1SpecAnalysers` runs the eight phase 1 analysers, and the analysers tables match what was built.
7. Phase 2, as epic `epic/api-phase-2`: add `ObservationSignals`, the observation analysers, `changelog-review` and the model steps, reusing the shared model step — `api/v1` with `gateway/healthy` yields zero findings, and a failed model step is dead-lettered and its rule findings stay:
   1. Move every tunable value to `config/spec.yaml` — [ticket](../../tickets/archive/api/ticket-27-spec-settings.md).
   2. Add the model step and confirm renames with it — [ticket](../../tickets/archive/api/ticket-28-spec-model-step.md). Then the coverage model steps — [ticket](../../tickets/archive/api/ticket-29-coverage-model-steps.md).
   3. Build `ObservationSignals` — [ticket](../../tickets/archive/api/ticket-30-observation-signals.md).
   4. Build the phase 2 analysers — tickets: [`spec-drift`](../../tickets/archive/api/ticket-31-spec-drift-analyser.md), [`deprecation-headers`](../../tickets/archive/api/ticket-32-deprecation-headers-analyser.md), [`undocumented-operations`](../../tickets/archive/api/ticket-33-undocumented-operations-analyser.md), [`changelog-review`](../../tickets/archive/api/ticket-34-changelog-review-analyser.md).
   5. Check phase 2 end to end — [ticket](../../tickets/archive/api/ticket-35-phase-2-acceptance.md). Done: `phase2SpecAnalysers` runs all twelve analysers, `src/api/phase-2.e2e.test.ts` checks them together, the code factory fixes a `spec-drift` finding, and the analysers tables match what was built.

## Open questions

- Should `breaking-responses` report a response field that's no longer required? Tools reading it may get nothing, but the plan only counts removals and type changes. — decide with the first company spec that does it.
- `templates/github/collect-spec.yml` runs `npx self-maintaining-mcp`, which needs the package published. Publish to npm, or ship a GitHub Action? — see [PIPELINE open questions](../PIPELINE/OVERVIEW.md#open-questions).
- Objects used as maps, whose keys are ids or customer data, put those keys in the shape. Should `shapeOf` collapse id-like keys, as `gateway-logs` does for paths? — decide before the first company's sandbox probe.
- How do observations from the company's CI and gateway reach us: a file in their artifact store, a push to an endpoint we host, or a shared bucket? Phase 0 writes to a local file. — decide with the first company.
- Which gateways do we support first? `GatewayFieldMap` covers any JSONL log; Kong, AWS API Gateway and nginx JSON formats get presets once a company uses them. — decide with the first company.
- Does `PIPELINE` replace `api-snapshot.yaml` itself, or does a person approve it first, as with `tool-snapshot.yaml`? — see [PIPELINE open questions](../PIPELINE/OVERVIEW.md#open-questions).
