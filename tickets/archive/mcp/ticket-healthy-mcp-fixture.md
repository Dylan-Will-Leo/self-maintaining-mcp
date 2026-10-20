# Healthy MCP fixture server

Branch: `feature/adapt-fixtures--healthy-mcp-fixture`, from `epic/adapt-fixtures`. Phase 0, ticket 3 of 6. Depends on [project scaffold](../../mcp/ticket-project-scaffold.md).

## What is the problem we are trying to solve?

Every analyser needs a well-designed server to stay silent on. The middleware and the recorded logs need a server to run against. There is none.

## Who is impacted?

Everyone building the usage middleware, the problem fixtures, the recorded logs and every analyser.

## What is the proposed solution?

Add a small dummy MCP server, `fixtures/mcp/healthy`, that shows good tool design, and a test helper that connects to it in memory.

## Technical approach

- `fixtures/mcp/healthy/server.ts` exports `createServer(hooks?: FixtureHooks): McpServer`. There's no stdio `main`. Tests never spawn processes.
- Four tools on a fake order store, with clear names, verb-first descriptions, zod input schemas with a description on every field, and annotations:

  | Tool | Input | Annotation |
  |---|---|---|
  | `get_order` | `{ orderId: string }` | `readOnlyHint` |
  | `list_orders` | `{ status?: 'open' \| 'shipped' \| 'refunded'; limit?: number }`, paginated | `readOnlyHint` |
  | `create_refund` | `{ orderId: string; amountCents: number }` | none |
  | `delete_order` | `{ orderId: string }` | `destructiveHint` |

- Data is an in-memory array of three fake orders. Handlers validate input, return structured content, and return `isError: true` for an unknown order. Nothing is thrown into the transport.
- `FixtureHooks = { beforeCall?: (tool: string) => void }`. The log recording scripts use it to advance a fake clock, so `durationMs` is deterministic.
- `fixtures/mcp/healthy/expected-tools.json` holds the expected `tools/list` result.
- `connectMcpFixture(name, hooks?)` in `test/fixtures.ts` links a `Client` and the server with `InMemoryTransport.createLinkedPair()` and returns the client.
- `loadMcpSourceFixture(name)` returns `server.ts` as `SourceFile[]`, for security analysers later.
- `tool-snapshot.yaml` in `config/healthy` must match `expected-tools.json`. A test checks this.

## Definition of done

- [x] Tests written first (TDD) and passing: `listTools` matches `expected-tools.json`, each tool succeeds on a valid call, an unknown order returns `isError`, and invalid arguments return a validation error
- [x] The test proving `config/healthy/tool-snapshot.yaml` matches the live tool list passes
- [x] Nothing in `fixtures/mcp/healthy` writes to stdout
- [x] `fixtures/README.md` lists `mcp/healthy`
- [x] Typecheck, lint and tests pass
