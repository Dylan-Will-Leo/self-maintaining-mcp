# Usage middleware

Branch: `feature/adapt-fixtures--usage-middleware`, from `epic/adapt-fixtures`. Phase 0, ticket 4 of 6. Depends on [adapt schemas](../archive/mcp/ticket-adapt-schemas.md) and [healthy MCP fixture](../archive/mcp/ticket-healthy-mcp-fixture.md).

## What is the problem we are trying to solve?

Hosted MCP servers don't know who is calling them. Nothing enforces `permissions.yaml` and nothing records per-user usage. The adapt agent's main input, the usage log, doesn't exist.

## Who is impacted?

- MCP server maintainers: they get per-user usage and enforced permissions.
- The adapt agent: every log-based analyser reads what this writes.

## What is the proposed solution?

Build `withUsage` as specified in [MCP contracts](../../plans/MCP/OVERVIEW.md#withusage). It wraps a server, resolves the caller's API key to a `userId`, rejects calls no grant covers, and records one `UsageEvent` per call.

## Technical approach

- `src/mcp/with-usage.ts` exports `withUsage(server, deps)`. Deps: `permissions`, `authenticate: (apiKey) => Promise<string | undefined>`, `sink: UsageSink`, `clock: () => Date`.
- The API key is read from `extra.authInfo.token`. Over HTTP the transport fills it from the `Authorization: Bearer` header. In tests, `InMemoryTransport` passes `authInfo` directly.
- Intercept at the `tools/call` handler so tools registered before or after wrapping are covered. Spike which SDK hook does this cleanly before writing the full feature.
- A grant covers a tool when a scope equals `tools:<name>` or `tools:*`, and `expires` is absent or later than `clock()`.
- Outcomes:

  | Case | Result to caller | Recorded `outcome` / `errorCode` |
  |---|---|---|
  | Valid key, granted, tool succeeds | Tool result | `ok` |
  | Tool returns `isError` | Tool result | `error` / `tool_error` |
  | Unknown tool | `isError` | `error` / `unknown_tool` |
  | No grant or expired grant | `isError` with `PermissionDenied` | `denied` |
  | Missing or unknown key | JSON-RPC error with `Unauthenticated` | `denied` / `unauthenticated`, `userId: 'anonymous'` |

- `argsHash` is the SHA-256 of the arguments as canonical JSON (sorted keys). Raw arguments and outputs are never stored.
- `outputBytes` is the UTF-8 byte length of the serialized result content.
- `UsageSink = { write(event: UsageEvent): Promise<void> }`. Two implementations: `createMemorySink()` for tests and `createJsonlSink(path)`, which appends one line per event. The file sink is the only file I/O.
- `sessionId` comes from `extra.sessionId`, falling back to one id per transport connection.

## Definition of done

- [ ] Tests written first (TDD), using `mcp/healthy`, `config/healthy`, a fake clock and the memory sink, covering every row of the outcomes table
- [ ] A granted, valid call is unchanged for the caller apart from being recorded
- [ ] Every recorded event parses with `UsageEventSchema`
- [ ] Two calls with the same arguments in a different key order produce the same `argsHash`
- [ ] No API key, raw argument or output appears in any event
- [ ] Nothing writes to stdout
- [ ] Typecheck, lint and tests pass
- [ ] [MCP contracts](../../plans/MCP/OVERVIEW.md#withusage) updated if the signature changed

## Out of scope

- Storing and rotating API keys — `authenticate` is a passed-in function, and tests use an in-memory map of fake keys.
- Rate limiting — the `rateLimit` setting in `server.yaml` is read by `middleware-audit`, not enforced yet.
- OAuth — see `mcp-oauth`, phase 4.
