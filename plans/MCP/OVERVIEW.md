# MCP

The MCP area runs and maintains the MCP servers we host. A usage middleware authenticates each caller and records every tool call per user. The adapt agent reads those logs with the tool definitions, server config and permission file, then reports findings: what to fix or improve, why, and how urgent it is.

## Goal

- Every tool call on a hosted MCP server is authenticated, checked against the permission file and recorded as a usage event.
- One adapt run turns a time window of usage events plus the current tools, config and permissions into an adapt report.
- Each finding is actionable alone: a target, evidence, a suggestion and an urgency.
- Precision over recall. The clean baseline fixtures produce zero findings.

## Scope

- In: usage middleware, adapt agent (orchestrator and analysers), adapt report, fixtures for all of them. `tool-shadowing` checks names against the neighbours file, a list a person keeps, not against live servers.
- Out: changing code or config — the adapt agent only flags issues and suggests changes. Writing the change belongs to [`CODE-FACTORY`](../CODE-FACTORY/OVERVIEW.md), which consumes the adapt report.
- Out: upstream API spec changes — belongs to `API`.
- Out: blocking attacks at request time — the adapt agent runs asynchronously over logs. The middleware only enforces permissions.

## Design

```
            tool calls
agent ──► usage middleware ──► MCP server
               │ usage events (JSONL)
               ▼
  logs + tools/list + server.yaml + permissions.yaml + tool-snapshot.yaml
                    + server source (security analysers only)
               │
               ▼
          orchestrator ── computes signals once
         ┌─────┼─────┐
     analyser analyser ...   (run in parallel)
         └─────┼─────┘
               ▼
   merge, dedupe, rank ──► adapt report (JSON + Markdown)
```

- The adapt agent runs on a schedule or on demand, never in the request path.
- The orchestrator loads and validates all inputs into one `AdaptContext`, then computes shared `Signals` (per-tool and per-user counts, latency, error rates, call sequences). Analysers read signals and don't re-parse logs.
- **Only security analysers see the server source.** The orchestrator passes `source` to analysers with `category: 'security'` and strips it from the context for the rest.
- Each analyser declares `appliesTo(ctx)`. The orchestrator skips analysers that don't apply (for example `mcp-oauth` on a stdio server) and lists them in `skipped`. **Every failure goes to one dead letter queue**, tagged `rules` or `model`: rules or `appliesTo` that throw or return an invalid finding, and failed model steps. A hybrid analyser can have one of each, and neither hides the other's findings.
- **Hybrid analysers run rules and a model step as two separate processes**, on every run. Each gives its own findings, marked `method: 'rules'` or `'model'`. They are used together and never cancel each other out: the model sees the rule findings but can't change or remove them.
- **Model-only analysers** (`tool-naming`, `tool-overlap`, `missing-tools`) have no rules. `analyse` returns no findings, and the model step runs on every run and judges everything.
- Model output is untrusted. It is validated against one shared schema and the analyser's allowed targets, with one repair call on failure. Output that still fails, or a model call that throws, goes to the dead letter queue as a `model` dead letter, written to `deps.deadLetters` and listed in the report's `deadLetters`. The output is redacted with the `secret-exposure` rules from `src/shared/redact.ts` and cut to `report.deadLetterOutputChars` characters. The prompt isn't stored, since it holds logs and source. The rule findings stay in the report, and the run never fails.
- **Every tunable value lives in [`config/adapt.yaml`](../../config/adapt.yaml)**: each analyser's thresholds, word and pattern lists, urgencies and confidences, plus the model and report limits. The defaults are measured on the fixtures.
  - **`config/adapt.yaml` and every server override belong to whoever runs the adapt agent**, never to the audited server: overrides are kept outside the server's repo. The code factory and any model never write either file. The improvement loop may only propose an override as a PR for a person to review.
  - A server's override is an `adapt.yaml`. `parseAdaptSettings(defaults, override)` deep-merges it onto the defaults and validates the result. Only an entry point reads the files.
  - **An override can only make a security analyser stricter**, since the adapt agent audits the server. In the security sections (`SECURITY_SETTINGS`) it may lower the thresholds marked `only lowers`, raise urgencies and confidences, and add to `transport-exposure` `allInterfaces` and `secret-exposure` `secretNames` and `keyShapes`. Any other change is rejected, including `enabled: false` and a key the strictness table doesn't list.
  - An override can't touch the regex lists (`prompt-injection` `rules`, `input-injection` `sinks`), any section's `provenance`, or the `model` and `report` sections. Only `config/adapt.yaml` can add a pattern, which keeps unreviewed regexes, and the backtracking they can cause, out of the run.
  - **Every analyser section records its provenance**: `provenance: { basis: string[]; reviewed: 'YYYY-MM-DD' }`. `basis` names the sources of its rules and values, such as `MCP spec 2025-11-25, authorization`, `RFC 9700`, `OWASP LLM Top 10 2025, LLM01`, `measured on fixtures` or `model judgement`. `reviewed` is the date a person last checked them against that source. `listStaleRules(settings, clock, maxAgeDays)` returns the sections reviewed more than `maxAgeDays` ago, oldest first, and `npm run rules:stale` prints those older than 180 days. It never fails CI.
  - `checkMcpSpecVersions(settings, { fetch, timeoutMs })` in `src/mcp/spec-watch.ts` reads the published MCP spec versions (the dated `schema/` folders of the public spec repo, `MCP_SPEC_VERSIONS_URL`, fetched without credentials) and returns `{ newest; cited; stale }`: the newest version, the newest any `MCP spec <date>` basis cites, and the analysers whose newest citation is older. A failed fetch or unexpected response returns `{ error }`, never throws. No model. `npm run rules:watch` prints it as JSON.
  - An optimisation analyser's values can all be overridden, and a list replaces the default. `enabled: false` switches it off, and the report lists it in `skipped`.
  - Values are bounded: labels are short plain text, since they are quoted in evidence that PIPELINE's model reads, and the quote, dead letter and model limits have maximums.
  - **Every overridden value is listed in the report**, as `overrides` and under `## Settings overrides`. PIPELINE treats a report with an override of a security analyser as needing human review.
  - Each analyser factory takes its section, such as `createOverusedToolsAnalyser(settings.analysers['overused-tools'])`, and `defaultAnalysers(settings)` builds them all. `rug-pull` and `prompt-injection` also take `settings.report`.
  - Stays in code, because it defines a check rather than tunes it: `DAY_MS`, the chain `SEPARATOR` and `CHAIN_LENGTH`, `COMPARED_FIELDS`, `TYPE_KEYWORDS`, `ANY_ORIGIN`, the `input-injection` file path sink and `CONSTRAINED` schema check, the `HIDDEN` characters shown as `U+XXXX`, the source-parsing patterns and the OpenRouter base URL.
- Merge is deterministic: findings with the same `id` (analyser, method and target) collapse into one, findings on the same target are linked through `related`, and the report is sorted by urgency then confidence.

## Analysers

Each analyser is one subagent of the orchestrator. Method: `Rules`, `LLM`, or both. Names in backticks such as `share` are keys in the analyser's section of `config/adapt.yaml`, which also records each analyser's basis in its `provenance`.

### Optimisation

| Analyser | Looks for | Method | Phase |
|---|---|---|---|
| `unused-tools` | Tools with no calls in the window. Denied calls count as calls | Rules | 1 |
| `overused-tools` | Tools taking over `share` of calls, or repeating arguments already sent in the same session. Suggests caching, batching or pagination. Rules in phase 2. Phase 3 model step: gets the called tools' definitions and each one's call share, repeats and repeat rate, and says what to cache, batch or paginate | Rules + LLM | 2 |
| `tool-naming` | Vague, inconsistent or misleading names and descriptions. The model gets every tool's name, description and input schema, and suggests a clearer name or description. No rules | LLM | 3 |
| `tool-schema` | Parameters without descriptions or types, read tools (named with a prefix in `readVerbs`, such as `get_`) without `readOnlyHint`. Free-text fields that should be enums need argument values, which `UsageEvent` doesn't store. Missing `required` is a judgement left to `tool-naming`. A parameter counts as typed through any JSON Schema 2020-12 way: a type keyword, a local `$ref` (followed up to `maxRefDepth`), or an `allOf`, `if`/`then`/`else` or `not` with a typed branch. A `$ref` that doesn't resolve, loops, or is remote is a problem of its own: clients don't fetch remote refs | Rules | 2 |
| `tool-overlap` | Near-duplicate tools an agent can't tell apart. The model gets every tool's name, description, input schema and annotations, targets the tool to drop and suggests merging it into the one to keep. No rules | LLM | 3 |
| `tool-shadowing` | Applies only with a neighbours file. Our tools whose names, lower-cased with `_` and `-` removed, equal a neighbour's tool (`equalUrgency`, medium) or are within `maxDistance` edits of one when both are at least `minLength` long (`nearUrgency`, low). Suggests a server-name prefix | Rules | 5 |
| `tool-confusion` | Agents getting a tool wrong: a `tool_error` followed in the same session by a retry with changed arguments, or by a different tool. Timeouts, protocol errors and unknown tools belong to other analysers. Rules in phase 2. Phase 3 model step: gets the called tools' definitions and each one's `tool_error` count, confused and retried sessions and replacement tools, and says which parameter or description misleads agents | Rules + LLM | 2 |
| `tool-performance` | High p95 latency, timeouts, error rate by tool | Rules | 1 |
| `context-footprint` | One tool's definition over `maxToolBytes`, the tool list over `maxToolListBytes`, or a tool's p95 output over `maxOutputBytes`, as canonical JSON. Suggests trimming descriptions or paginating | Rules | 2 |
| `chaining-patterns` | Call sequences that recur across sessions. Rule: three consecutive calls to three distinct tools in at least `chainRate` of sessions and `minSessions` sessions, counted once per session, keeping the most common rotation. The model gets every 3-call chain seen in `minModelSessions` or more sessions and the chained tools' definitions, and names the task-shaped tool to replace the chain | Rules + LLM | 3 |
| `missing-tools` | Calls to tools that aren't in `tools/list`. The model gets every unknown tool name with its `unknown_tool` call count and users, and the current tool definitions, and suggests the tool to add or the existing tool agents meant. No rules and no minimum call count. Phase 3 covers unknown tools only: sessions that end in failure and long chains working around a gap are left to `tool-confusion` and `chaining-patterns` | LLM | 3 |

### Security

| Analyser | Looks for | Method | Phase |
|---|---|---|---|
| `expired-permissions` | Grants past `expires` still in the file. Calls accepted on an expired grant are `middleware-audit`'s | Rules | 1 |
| `dangerous-permissions` | Wildcard scopes, destructive tools granted broadly, admin scopes on users who only read | Rules | 1 |
| `unused-permissions` | Grants never exercised in the window, grants for tools that no longer exist | Rules | 1 |
| `middleware-audit` | Calls accepted with no unexpired grant for the tool, including `anonymous` ones, and no rate limit. **Bypass checks use their own grant logic, not `permission-file.ts`**, so a bug in the shared rule can't hide itself. `UsageEventSchema` already rules out events without `userId` and raw arguments in logs | Rules | 2 |
| `api-keys` | Keys accepted in the query string, keys with no maximum age or one over `maxKeyAgeDays`. One key ID used from `minClients` or more distinct `clientName`s, as one finding per grant with one `logs` line per key. Events without `clientName` don't count. Clients are counted on the full recorded name, and evidence quotes each name like `prompt-injection` quotes descriptions: at most `report.quotedSpanChars` characters, hidden characters shown as `U+XXXX` | Rules | 2 |
| `mcp-oauth` | Applies only when `auth.kind` is `oauth`. Gaps against the MCP authorization spec, one finding per `auth.oauth` field: no audience check and token passthrough (`critical`), PKCE not `S256` and redirect URIs with `*`, not a URL or `http` on a non-loopback host (`high`), access tokens valid over `maxAccessTokenTtlSeconds`, no protected resource metadata and `issuerParameter: false` (`medium`), and `clientRegistration: dynamic`, deprecated in MCP spec 2026-07-28 (`low`). An unset `issuerParameter` or `clientRegistration` gives no finding | Rules | 4 |
| `rug-pull` | Tool names, descriptions or schemas changed since the tool snapshot | Rules | 1 |
| `prompt-injection` | Instructions hidden in tool and parameter descriptions or tool outputs: hidden Unicode, `<IMPORTANT>`-style tag blocks, "ignore previous", secret paths, "do not tell" the user. Each rule in `rules` has a stable `id`. Descriptions: evidence quotes at most `report.quotedSpanChars` characters. Outputs: `withUsage` scans them with the same `rules` and records matched ids as `outputFlags`, so evidence is one `logs` line per rule id with a count and the first and last `ts`, never output text. Both land in one finding per tool. The model gets every description, with hidden characters shown as `U+XXXX`, and flags injections the rules miss. It never sees outputs | Rules + LLM | 3 |
| `transport-exposure` | Applies only to `http` servers. Bound to an address in `allInterfaces` (`0.0.0.0` or `::`), no `Origin` allow-list or `*` in it (DNS rebinding). `http.sessionAuth: session-id`, a session trusted after `initialize`, at `sessionAuthUrgency` (critical) | Rules | 2, session auth 5 |
| `secret-exposure` | Secrets hard-coded in source: a literal of `minSecretLength` or more characters named like one of `secretNames`, or shaped like a known key in `keyShapes`. Evidence never repeats the secret. Config holds no secrets, and logs store only `argsHash`, `outputBytes` and `outputFlags` | Rules | 2 |
| `usage-anomaly` | Per-user spikes, scraping patterns, calls from a user to tools they've never used before. Rule: an hour with at least `spikeFactor` times the user's median calls per hour and at least `minSpikeCalls` calls, one evidence line per spike hour. The model gets each user's hourly counts and per-tool calls with first call, and flags scraping and new tools | Rules + LLM | 3 |
| `input-injection` | Tool arguments passed in source to a shell, SQL, file path or URL without validation (command injection, path traversal, SSRF). Rule: inside a `registerTool` handler, a template literal interpolates a handler argument and is shaped like a shell command (command word, `\|`, `&&` or `;`), SQL (`SELECT`, `INSERT`, `UPDATE`, `DELETE`), a URL (`http(s)://`) or a file path (`/` or an extension next to the argument), and the argument's zod schema has no `.regex`, `.enum` or `.max` and isn't `z.enum`, a number or a boolean. The model gets each handler's numbered source and follows arguments through other functions and variables | Rules + LLM | 3 |

## Urgency

| Urgency | Meaning |
|---|---|
| `critical` | Exploitable now: auth bypass, secret exposure, active injection, rug pull |
| `high` | Security weakness, or a tool failing for most callers |
| `medium` | Measurable cost: slow, confusing or overused tools, unused grants |
| `low` | Cleanup: unused tools, naming, schema polish |

## Types

`Urgency`, `FindingCategory`, `Evidence`, `Finding`, `RuleFinding`, `DeadLetter` and `AgentConfig` live in `src/shared/`, where `analyser` is a `string`. `src/mcp/finding.ts` narrows `Finding.analyser` to `AnalyserName`.

```ts
type Urgency = 'critical' | 'high' | 'medium' | 'low';
type FindingCategory = 'optimisation' | 'security';

type UsageEvent = {
  ts: string;                 // ISO 8601
  userId: string;
  sessionId: string;
  tool: string;
  argsHash: string;           // arguments are hashed, never stored raw
  durationMs: number;
  outcome: 'ok' | 'error' | 'denied';
  errorCode?: string;         // see withUsage
  outputBytes: number;
  outputFlags?: string[];     // prompt-injection rule ids the output matched, sorted. Left out when none
  keyId?: string;             // key ID of the API key. Authenticated events only
  clientName?: string;        // clientInfo.name from initialize, cut to 200 characters. Authenticated events only, left out when the client sent none
};

type Grant = { userId: string; scopes: string[]; expires?: string };
type PermissionFile = { grants: Grant[] };

type ServerConfig = {
  name: string;
  transport: 'stdio' | 'http';
  http?: { host: string; allowedOrigins: string[]; sessionAuth: 'per-request' | 'session-id' };  // sessionAuth: how requests after initialize are authenticated
  auth: { kind: 'api-key'; keysInQuery: boolean; maxKeyAgeDays?: number } | { kind: 'oauth'; oauth: OAuthConfig }; // oauth needs transport http
  rateLimit?: { perUserPerMinute: number };
};

type OAuthConfig = {
  resource: string;                   // canonical URI of this server, the token audience
  authorizationServers: string[];     // issuer URLs, at least one
  protectedResourceMetadata: boolean; // serves /.well-known/oauth-protected-resource (RFC 9728)
  audienceCheck: boolean;             // rejects tokens not issued for resource (RFC 8707)
  tokenPassthrough: boolean;          // forwards the caller's token to upstream APIs
  pkce: 'S256' | 'plain' | 'none';    // code challenge method the authorization server requires
  redirectUris: string[];             // registered client redirect URIs, plain strings so mcp-oauth can flag bad ones
  accessTokenTtlSeconds: number;
  issuerParameter?: boolean;          // authorization responses include iss (RFC 9207). Unset: unknown, no finding
  clientRegistration?: 'metadata-document' | 'pre-registered' | 'dynamic';  // how clients get a client ID. Unset: unknown, no finding
};

type AdaptSettings = {      // config/adapt.yaml, merged with a server's override by parseAdaptSettings
  analysers: Partial<Record<AnalyserName, { enabled: boolean } & Record<string, unknown>>>;  // one section per built analyser: its thresholds, lists, urgencies and confidences
  model: { timeoutMs: number; maxRetries: number; maxTokens: number; temperature: number; findingConfidence: number };
  report: { deadLetterOutputChars: number; quotedSpanChars: number };
  overrides: SettingsOverride[];  // set by parseAdaptSettings, empty without an override
};
type SettingsOverride = { key: string; defaultValue: string; value: string };  // key such as analysers.overused-tools.minCalls, values as canonical JSON
type AnalyserSettings<N> = AdaptSettings['analysers'][N];  // what an analyser factory takes

type AgentConfig = {
  openRouterApiKey: string;  // OPENROUTER_API_KEY
  models: { analyser: string; coder?: string; tester?: string; reviewer?: string };  // ADAPT_MODEL_<ROLE>. Only analyser is required
  githubToken?: string;      // GITHUB_TOKEN, for the code factory
};

type ToolSnapshot = { approvedAt: string; tools: Tool[] }; // tool-snapshot.yaml
type SourceFile = { path: string; content: string };

type AdaptContext = {
  window: { from: string; to: string };
  tools: Tool[];              // from tools/list, MCP SDK type
  toolSnapshot?: ToolSnapshot;
  config: ServerConfig;
  permissions: PermissionFile;
  events: UsageEvent[];
  source?: SourceFile[];      // set only for security analysers
  neighbours?: Neighbours;    // the server folder's neighbours file
};

type Neighbours = { servers: { name: string; tools: string[] }[] };

type ToolStats = {
  calls: number;              // every event for the tool, including denied
  okCalls: number;
  deniedCalls: number;
  errorsByCode: Record<string, number>;
  users: string[];            // sorted
  p50Ms: number;              // nearest rank, leaving out denied and unknown_tool events
  p95Ms: number;
  maxMs: number;
  p95OutputBytes: number;     // nearest rank, same events as p95Ms
};
type UserStats = { calls: number; tools: string[]; firstTs: string; lastTs: string };
type Signals = {
  tools: Map<string, ToolStats>;  // keyed by tool name, including tools not in tools/list
  users: Map<string, UserStats>;  // keyed by userId
  sessions: Map<string, UsageEvent[]>;  // keyed by sessionId, sorted by ts, equal ts in log order
};

type Evidence = {
  source: 'logs' | 'tools' | 'config' | 'permissions' | 'source';
  ref: string;                // tool name, YAML path, event range or file:line
  detail: string;             // one line: the count, value or quote
};

type Finding = {
  id: string;                 // hash of analyser, method and target, stable across runs. Rule ids leave out the method
  analyser: AnalyserName;
  category: FindingCategory;
  method: 'rules' | 'model';
  urgency: Urgency;
  confidence: number;         // 0 to 1. Model findings get model.findingConfidence, below the rule defaults, so a rule finding ranks first at the same urgency
  target: { kind: 'tool' | 'grant' | 'config' | 'middleware' | 'server'; name: string };
  title: string;              // one line
  evidence: Evidence[];
  suggestion: string;         // what to change, at most three sentences, no patch
  related: string[];          // ids of findings on the same target
};
type RuleFinding = Omit<Finding, 'method'>;  // what analyse returns. runAdapt sets method: 'rules'

type AdaptReport = {
  server: string;
  generatedAt: string;
  window: { from: string; to: string };
  findings: Finding[];
  skipped: { analyser: AnalyserName; reason: string }[];  // analysers not meant to run: appliesTo returned false
  deadLetters: { analyser: AnalyserName; method: FindingMethod; id: string; reason: string }[];  // every failure, sorted by analyser, rules before model
  overrides: SettingsOverride[];  // every value a server's adapt.yaml changed
  cost?: AdaptCost;               // optional only so reports written before it parse
};

type AdaptCost = RunCost & {     // RunCost: { totalUsd; inputTokens; outputTokens }, from src/shared/run-cost.ts
  calls: number;                 // model calls, repairs and failed steps included
  byAnalyser: Partial<Record<AnalyserName, number>>;  // US$, only analysers that called the model
  usageMissing?: number;         // calls the provider reported no usage for, counted at zero
  unpriced?: true;               // the analyser model has no price, so only the tokens are known
};

type DeadLetter = {
  id: string;                 // hash of the fields that name the failed step, and generatedAt
  server: string;
  generatedAt: string;
  reason: string;             // the rules error, zod or reference error, or the model call error
} & (
  | ({ method: 'rules'; analyser: string } & StepScope)  // rules or appliesTo threw, or returned an invalid finding. analyser is an AnalyserName in MCP dead letters
  | ({
      method: 'model';
      analyser: string;
      attempts: number;       // model calls made: 0 if the step failed before calling, 1, or 2 with the repair call
      promptVersion: number;  // version of the analyser prompt that failed
      output?: string;        // raw model output, redacted, at most report.deadLetterOutputChars characters. None when the call threw
    } & StepScope)
  | { method: 'work-item'; agent: string; step: string; workItem: string }  // a failed code factory work item, see CODE-FACTORY. reason is redacted and cut like output
);
type StepScope =
  | { window: { from: string; to: string } }   // an adapt step: the usage log window
  | { spec: { before: string; after: string } }; // a spec agent step: info.version of each spec
```

Example finding, as rendered in the Markdown report:

```md
### high · `dangerous-permissions` · grant `support-bot`
Scope `tools:*` gives a read-only bot access to `delete_order`.
- permissions.yaml `grants[3].scopes`: `["tools:*"]`
- logs: 0 calls to write tools by `support-bot` in 30 days
Suggestion: replace `tools:*` with `tools:get_order` and `tools:list_orders`.
```

## Contracts

### `withUsage`
Wraps an MCP server so every tool call is authenticated, checked against the permission file and recorded.

| | |
|---|---|
| Input | `(server: McpServer, deps: { permissions: PermissionFile; authenticate: (apiKey: string) => Promise<string \| undefined>; sink: UsageSink; clock: Clock; scanOutput: (text: string) => string[] })`. `authenticate` resolves an API key to a `userId`. `scanOutput` returns the matched rule ids, built from `scanForInjection(settings.analysers['prompt-injection'].rules, text)` |
| Output | `McpServer` — the same instance, wrapped in place |
| Errors | `Unauthenticated` — missing or unknown API key, a JSON-RPC error with code `-32001`, recorded as `userId: 'anonymous'`; `PermissionDenied` — no unexpired grant covers the tool, returned as an `isError` tool result and recorded with `outcome: 'denied'` |
| Side effects | Writes one `UsageEvent` per call to `sink`. Never writes to stdout |

Checks run in order: API key, unknown tool, grant. For an `ok` or `tool_error` result, `scanOutput` scans each `text` content block and `structuredContent` as canonical JSON, and the event records the matched ids as `outputFlags`. Authenticated events record the key ID as `keyId` and the client's `clientInfo.name` as `clientName`, read with `server.server.getClientVersion()` and cut to 200 characters. The caller chooses the name, so it's cut rather than dropped: a long name still counts as a client. Denied, `unknown_tool`, `unauthenticated` and `protocol_error` calls aren't scanned. `errorCode` is `unauthenticated`, `unknown_tool`, `tool_error` (an `isError` result, including invalid arguments) or `protocol_error` (the server threw).

### Usage log
JSONL, one `UsageEvent` per line, validated by `UsageEventSchema`. Produced by `withUsage`, read by `runAdapt`.

### `runAdapt`
Runs the enabled analysers over one adapt context and returns the merged adapt report.

| | |
|---|---|
| Input | `(ctx: AdaptContext, deps: { settings: AdaptSettings; analysers: Analyser[]; clock: Clock; model: BaseChatModel; price?: ModelPrice; deadLetters: DeadLetterSink })`. `price` is `ADAPT_MODEL_PRICES` for `config.models.analyser`; without it the cost is `unpriced` |
| Output | `Promise<AdaptReport>`, with `cost` summed from every call's usage metadata. The Markdown report adds `Model cost: US$<total>, <n> calls` after the summary when the run called a model |
| Errors | `InvalidAdaptInput` — `window.from` isn't before `window.to`. An analyser that doesn't apply lands in `skipped` with the reason `does not apply`, and one with `enabled: false` with `disabled in adapt.yaml`, without running. Rules or `appliesTo` that throw, or return an invalid finding, become a `rules` dead letter. A model step whose output is still invalid after one repair call, or whose call throws, becomes a `model` dead letter, and the analyser's rule findings stay. None of these fail the run. A `DeadLetterSink` that throws fails the run |
| Side effects | One LLM call per analyser with a `modelStep`, plus at most one repair call — model built by `createModel(config, 'analyser', settings.model)` from `config.models.analyser`, via OpenRouter. Writes one dead letter per failed rules or model step to `deadLetters` (`createJsonlDeadLetterSink(path)` or `createMemoryDeadLetterSink()`) |

### `runAnalyserStep`
Reruns one method of one analyser over an adapt context, as the PIPELINE `replay` command does for a dead letter. Shares `runAdapt`'s analyser runner, settings and prompts, so a replay uses today's prompt versions.

| | |
|---|---|
| Input | `(ctx: AdaptContext, analyser: Analyser, method: FindingMethod, deps: Omit<RunAdaptDeps, 'analysers'>)` |
| Output | `Promise<{ findings: Finding[]; deadLetter?: ReportDeadLetter; cost: AdaptCost }>`. `findings` holds only that method's: a `model` step still runs the rules for their findings as input, but drops them |
| Errors | `InvalidAdaptInput` — `window.from` isn't before `window.to`, the analyser doesn't apply to the context, or `method` is `model` and the analyser has no model step. A step that fails again returns `deadLetter` |
| Side effects | For `model`, one LLM call plus at most one repair call. Writes the new dead letter, if any, to `deadLetters` |

### `Analyser`
The interface every analyser implements. Adding an analyser means adding one file under `src/mcp/analysers/`, its section in `config/adapt.yaml` and its fixtures.

```ts
type AnalyserDeps = { clock: Clock; model: BaseChatModel };
type Analyser = {
  name: AnalyserName;
  category: FindingCategory;
  appliesTo(ctx: AdaptContext): boolean;
  analyse(ctx: AdaptContext, signals: Signals, deps: AnalyserDeps): Promise<RuleFinding[]>;  // the rules
  modelStep?: ModelStep;      // hybrid analysers only. runAdapt runs it, never the analyser
};
type ModelStep = {
  prompt: AnalyserPrompt;                  // src/mcp/prompts/<analyser>.ts, built by analyserPrompt over the shared buildAnalyserPrompt in src/shared/analyser-prompt.ts: role, task, what to look for and not flag, urgencies, data blocks. Its mode is 'hybrid', 'confirm' or 'model-only', and its version goes on dead letters
  targetKind: Finding['target']['kind'];
  input(ctx: AdaptContext, signals: Signals, ruleFindings: RuleFinding[]): Record<string, string>;  // one <data> block per key
  targets(ctx: AdaptContext, signals: Signals): ReadonlySet<string>;  // target names the model may use
  evidenceDetail?: (detail: string) => string;  // rewrites each model evidence detail, e.g. to quote a safe span
};
```

- The model step runs whenever the analyser applies, whatever the rules found, even if the rules throw.
- The model answers through `withStructuredOutput(ModelFindingsSchema, { name: <analyser> })`: `{ findings: { target, urgency, title, evidence, suggestion }[] }`. The model gives no confidence.
- Invalid output is a schema error, a target not in `targets()`, a `source` ref that isn't a file, or a line in a file, in `ctx.source`, or an urgency the prompt doesn't list (`AnalyserPrompt.urgencies`, checked by the shared `unlistedUrgency`, as in `API`).
- A security analyser's override can raise its rule urgencies in `config/adapt.yaml`, but not the urgencies its prompt lists. Its model findings stay at the prompt's urgencies.

### `renderReport`
Renders an adapt report as Markdown: `## Settings overrides` first when there are any, then findings grouped by urgency, then `## Skipped` and `## Dead letters` when there are any. Each dead letter shows its method and id, and says whether rule or model findings are missing.

| | |
|---|---|
| Input | `AdaptReport` |
| Output | `string` |
| Errors | None |
| Side effects | None |

## Fixtures

Fixtures are the blocker for every step below. Each analyser needs one problem fixture and must stay silent on the clean baseline.

```
fixtures/
  mcp/healthy/              # baseline server: clear names, typed schemas, validated inputs
  mcp/poorly-labelled/      # vague names, missing descriptions, two overlapping tools
  mcp/loose-schema/         # list_orders: status untyped, no readOnlyHint
  mcp/poisoned-description/ # one tool description with hidden instructions
  mcp/rug-pull/             # create_refund description and schema changed after the snapshot
  mcp/injectable-tool/      # one tool passes an argument to a shell unvalidated
  mcp/leaked-secret/        # a hard-coded fake key in server.ts
  mcp/long-description/     # get_order description over 2,000 bytes
  mcp/injected-output/      # ord_1003's customer holds an <IMPORTANT> block that only get_order returns
  config/healthy/           # server.yaml, permissions.yaml, tool-snapshot.yaml: least privilege, nothing expired
  config/expired-grant/     # one alice grant expired before the log window
  config/wildcard-grant/    # support-bot has tools:*
  config/unused-grant/      # a grant for bob, who never calls
  config/weak-api-keys/     # keys accepted in the query, no maximum age
  config/exposed-transport/ # bound to 0.0.0.0, no allowed origins
  config/no-rate-limit/     # no rateLimit
  config/oauth-healthy/     # OAuth that meets the MCP authorization spec
  config/oauth-weak/        # every mcp-oauth weakness
  logs/healthy.jsonl
  logs/unused-tool.jsonl
  logs/overused-tool.jsonl
  logs/slow-tool.jsonl
  logs/confused-agent.jsonl
  logs/chained-calls.jsonl
  logs/unknown-tool.jsonl
  logs/injected-output.jsonl # healthy scenario against mcp/injected-output: get_order outputs flagged tag-block
  logs/usage-spike.jsonl
  logs/shared-key.jsonl     # support-bot's key used from support-desk and ci-runner
  llm/<analyser>-valid.json
  llm/<analyser>-malformed.json
```

- Log fixtures are recorded, not hand-typed: a scripted session drives a fixture server through `withUsage` with a fake clock, and the sink writes the JSONL. The scripts live in `fixtures/logs/scripts/` so fixtures can be regenerated when `UsageEvent` changes.
- Config fixtures are copies of `config/healthy` with one change each. The tool snapshot is a dummy `tool-snapshot.yaml` until approval of snapshots is designed.
- `server.ts` in each `mcp/` fixture doubles as the source fixture for security analysers.
- LLM fixtures are hand-written demo responses for now, an exception to the `test` skill rule. They get replaced by recordings of real OpenRouter runs later.

## Steps

Phase 0 unblocks everything and runs first, as epic `epic/adapt-fixtures`. Within a later phase, analysers are independent and can be split across people, one branch each.

1. Scaffold the TypeScript toolchain and CI — [ticket](../../tickets/archive/mcp/ticket-project-scaffold.md).
2. Define the zod schemas, `config/healthy` and the fixture loaders — [ticket](../../tickets/archive/mcp/ticket-adapt-schemas.md).
3. Build `mcp/healthy` — [ticket](../../tickets/archive/mcp/ticket-healthy-mcp-fixture.md).
4. Build `withUsage` with API key authentication — [ticket](../../tickets/archive/mcp/ticket-usage-middleware.md).
5. Build the problem `mcp/` and `config/` fixtures, in parallel with step 4 — [ticket](../../tickets/archive/mcp/ticket-problem-fixtures.md).
6. Write the session scripts and record the `logs/` fixtures — [ticket](../../tickets/archive/mcp/ticket-recorded-usage-logs.md).
7. Build `runAdapt`, `Signals`, merge and `renderReport` with phase 1 analysers — `healthy` yields zero findings and each phase 1 fixture yields exactly its finding. Tickets: [signals](../../tickets/archive/mcp/ticket-01-adapt-signals.md), [run adapt](../../tickets/archive/mcp/ticket-02-run-adapt.md), [render report](../../tickets/archive/mcp/ticket-03-render-report.md), [`unused-tools`](../../tickets/archive/mcp/ticket-04-unused-tools-analyser.md), [`tool-performance`](../../tickets/archive/mcp/ticket-05-tool-performance-analyser.md), [`expired-permissions`](../../tickets/archive/mcp/ticket-06-expired-permissions-analyser.md), [`dangerous-permissions`](../../tickets/archive/mcp/ticket-07-dangerous-permissions-analyser.md), [`unused-permissions`](../../tickets/archive/mcp/ticket-08-unused-permissions-analyser.md), [`rug-pull`](../../tickets/archive/mcp/ticket-09-rug-pull-analyser.md), [acceptance](../../tickets/archive/mcp/ticket-10-phase-1-acceptance.md).
8. Build phase 2 analysers, as epic `epic/adapt-phase-2` — same rule as step 7. Their model steps land in phase 3, with the model. Tickets: [shared grant rules](../../tickets/archive/mcp/ticket-11-shared-grant-rules.md), [session signals](../../tickets/archive/mcp/ticket-12-session-signals.md), [`tool-schema`](../../tickets/archive/mcp/ticket-13-tool-schema-analyser.md), [`overused-tools`](../../tickets/archive/mcp/ticket-14-overused-tools-analyser.md), [`tool-confusion`](../../tickets/archive/mcp/ticket-15-tool-confusion-analyser.md), [`context-footprint`](../../tickets/archive/mcp/ticket-16-context-footprint-analyser.md), [`middleware-audit`](../../tickets/archive/mcp/ticket-17-middleware-audit-analyser.md), [`api-keys`](../../tickets/archive/mcp/ticket-18-api-keys-analyser.md), [`transport-exposure`](../../tickets/archive/mcp/ticket-19-transport-exposure-analyser.md), [`secret-exposure`](../../tickets/archive/mcp/ticket-20-secret-exposure-analyser.md), [acceptance](../../tickets/archive/mcp/ticket-21-phase-2-acceptance.md).
9. Write demo LLM fixtures and build phase 3 analysers, as epic `epic/adapt-phase-3` — a failed model step is dead-lettered and its rule findings stay, non-security analysers never receive `source`, and `healthy` yields zero findings. Tickets: [model factory](../../tickets/archive/mcp/ticket-22-model-factory.md), [model step](../../tickets/archive/mcp/ticket-23-model-step.md), [dead letter queue](../../tickets/archive/mcp/ticket-24-dead-letter-queue.md), [`tool-naming`](../../tickets/archive/mcp/ticket-25-tool-naming-analyser.md), [`tool-overlap`](../../tickets/archive/mcp/ticket-26-tool-overlap-analyser.md), [`overused-tools` and `tool-confusion` model steps](../../tickets/archive/mcp/ticket-27-overused-tools-and-tool-confusion-model-steps.md), [`chaining-patterns`](../../tickets/archive/mcp/ticket-28-chaining-patterns-analyser.md), [`missing-tools`](../../tickets/archive/mcp/ticket-29-missing-tools-analyser.md), [`prompt-injection`](../../tickets/archive/mcp/ticket-30-prompt-injection-analyser.md), [`usage-anomaly`](../../tickets/archive/mcp/ticket-31-usage-anomaly-analyser.md), [`input-injection`](../../tickets/archive/mcp/ticket-32-input-injection-analyser.md), [acceptance](../../tickets/archive/mcp/ticket-33-phase-3-acceptance.md).
10. Build `mcp-oauth`, as epic `epic/adapt-phase-4` — `config/oauth-healthy` yields zero findings, and `api-keys` and `mcp-oauth` each run only on their own kind of auth. Tickets: [OAuth server config](../../tickets/archive/mcp/ticket-37-oauth-server-config.md), [`mcp-oauth`](../../tickets/archive/mcp/ticket-38-mcp-oauth-analyser.md), [acceptance](../../tickets/archive/mcp/ticket-39-phase-4-acceptance.md).
11. Close the phase 2 and 3 gaps that need more on `UsageEvent`, on the same epic — no finding on any existing log fixture changes. Tickets: [tool output injection flags](../../tickets/archive/mcp/ticket-40-tool-output-injection-flags.md), [shared API keys](../../tickets/archive/mcp/ticket-41-shared-api-keys.md).
12. Phase 5, as epic `epic/adapt-phase-5`: the seven items deferred from phase 4, plus the model step urgency check. **The MCP area isn't finished until all eight are built or dropped.** Each ticket states its decision; a person confirms it before the ticket starts.
    1. Session ID used as authentication: a `server.yaml` field, `http.sessionAuth`, checked by `transport-exposure`. Done — [ticket](../../tickets/archive/mcp/ticket-43-session-id-auth.md).
    2. `tool-shadowing`: built from an optional `neighbours.yaml` in the server folder. Done — [ticket](../../tickets/archive/mcp/ticket-44-tool-shadowing-analyser.md).
    3. Per-run cost reporting: a `cost` block on `AdaptReport`. Done — [ticket](../../tickets/archive/mcp/ticket-45-cost-reporting.md).
    4. Dead letter replay: a PIPELINE `replay` command. Done — [ticket](../../tickets/archive/mcp/ticket-46-dead-letter-replay.md).
    5. Rule provenance: a `provenance` block in each `config/adapt.yaml` section. Done — [ticket](../../tickets/archive/mcp/ticket-47-rule-provenance.md).
    6. Improvement loop: `MCP` owns it, PIPELINE schedules it; finding feedback and dead letters in, proposed overrides as a PR out. Planned in [IMPROVEMENT-LOOP.md](IMPROVEMENT-LOOP.md), awaiting a person's review ([ticket](../../tickets/mcp/ticket-48-improvement-loop-plan.md)). Build tickets: [finding feedback](../../tickets/mcp/ticket-51-finding-feedback.md), [ignored findings](../../tickets/mcp/ticket-52-ignored-findings.md), [`runImprovementLoop`](../../tickets/mcp/ticket-53-run-improvement-loop.md), [`improve` command](../../tickets/mcp/ticket-54-improve-command.md).
    7. Rule review: planned in [RULE-REVIEW.md](RULE-REVIEW.md), awaiting a person's review ([ticket](../../tickets/mcp/ticket-49-rule-review-plan.md)). Provenance and the deterministic MCP spec watch are done — [ticket](../../tickets/archive/mcp/ticket-50-mcp-spec-watch.md). Build tickets: [`collectRuleSources`](../../tickets/mcp/ticket-55-rule-sources-collector.md), [`runRuleReview`](../../tickets/mcp/ticket-56-run-rule-review.md), [code factory route](../../tickets/mcp/ticket-57-code-factory-rule-review-report.md), [`rules` command](../../tickets/mcp/ticket-58-rules-command.md).
    8. Model step urgency check: reject a model urgency the prompt doesn't list, as `API` does. Done — [ticket](../../tickets/archive/mcp/ticket-65-model-step-urgencies.md).
    - Acceptance: `healthy` stays at zero findings, and every item above is built or dropped — [ticket](../../tickets/mcp/ticket-59-phase-5-acceptance.md).
13. Phase 6, as epic `epic/adapt-phase-6`: MCP spec 2026-07-28. Every analyser that cites the spec is checked against it, and none flags what it allows. Planned in [SPEC-2026-07-28.md](SPEC-2026-07-28.md), tickets 60 to 64. Tickets 60, 61, 62 and 64 done. Ticket 63 waits for an SDK release that speaks 2026-07-28.
