# Adapt input schemas and fixture loaders

Branch: `feature/adapt-fixtures--adapt-schemas`, from `epic/adapt-fixtures`. Phase 0, ticket 2 of 6. Depends on [project scaffold](../../mcp/ticket-project-scaffold.md).

## What is the problem we are trying to solve?

Every adapt agent input crosses a boundary: usage logs, `server.yaml`, `permissions.yaml`, `tool-snapshot.yaml` and model output. There are no zod schemas for them yet. Without schemas, fixtures can drift from the types in [MCP types](../../../plans/MCP/OVERVIEW.md#types) and nothing catches it. Tests also have no shared way to load fixtures.

## Who is impacted?

Everyone building phase 0 to 3. Every later ticket loads fixtures through these loaders.

## What is the proposed solution?

Add one zod schema per type in the plan, the `config/healthy` fixture, and loaders in `test/fixtures.ts`. Schemas and fixtures are tested against each other.

## Technical approach

- One file per schema in `src/mcp/`, each exporting the schema and the inferred type:

  | File | Exports |
  |---|---|
  | `usage-event.ts` | `UsageEventSchema`, `UsageEvent` |
  | `permission-file.ts` | `PermissionFileSchema`, `PermissionFile`, `Grant` |
  | `server-config.ts` | `ServerConfigSchema`, `ServerConfig` |
  | `tool-snapshot.ts` | `ToolSnapshotSchema`, `ToolSnapshot` |
  | `finding.ts` | `FindingSchema`, `Finding`, `Urgency`, `FindingCategory`, `Evidence` |

- Re-export them from `src/mcp/index.ts`.
- `parseUsageLog(text: string): UsageEvent[]` parses JSONL. It throws `InvalidAdaptInput` naming the line number of the first bad line.
- `config/healthy/`:
  - `server.yaml`: name `orders`, `transport: http`, host `127.0.0.1`, one allowed origin, `auth.kind: api-key`, `keysInQuery: false`, `maxKeyAgeDays: 90`, a rate limit.
  - `permissions.yaml`: `alice` with write scopes, `support-bot` with read scopes only. No wildcards, nothing expired.
  - `tool-snapshot.yaml`: the four `mcp/healthy` tools (see [healthy MCP fixture](../../mcp/ticket-healthy-mcp-fixture.md)), written by hand for now.
- `test/fixtures.ts` loaders, all returning parsed types:
  - `loadConfigFixture(name)` returns `{ config, permissions, toolSnapshot }`.
  - `loadUsageLogFixture(name)` returns `UsageEvent[]`.
- Timestamps are ISO 8601 UTC strings. `Finding.confidence` is between 0 and 1.

## Definition of done

- [x] Tests written first (TDD) and passing for each schema: valid input parses, and each invalid case throws `InvalidAdaptInput` (missing field, wrong enum, `confidence` above 1, bad timestamp)
- [x] `loadConfigFixture('healthy')` parses all three files
- [x] `parseUsageLog` reports the line number of a bad line
- [x] `fixtures/README.md` created, listing `config/healthy` in one line
- [x] Typecheck, lint and tests pass
- [x] Any type that changed while writing the schemas is updated in [MCP types](../../../plans/MCP/OVERVIEW.md#types)

## Out of scope

- `AdaptContext`, `Signals` and `AdaptReport` schemas — built in phase 1 with `runAdapt`.
