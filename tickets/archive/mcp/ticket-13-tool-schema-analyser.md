# `tool-schema` analyser

Branch: `feature/adapt-phase-2--tool-schema-analyser`, from `epic/adapt-phase-2`. Phase 2, ticket 13 of 21. No dependencies.

## What is the problem we are trying to solve?

An agent picks a tool and fills in its arguments from the tool's input schema alone. A parameter with no description or no type leaves the agent guessing, so it sends bad arguments. A read tool without `readOnlyHint` makes clients ask for approval on every call, or treat it as a write.

## Who is impacted?

Agents calling the server, and MCP server maintainers who can't see why calls fail.

## What is the proposed solution?

Flag tools whose input schema or annotations are incomplete, one finding per tool, listing each problem.

## Technical approach

- `src/mcp/analysers/tool-schema.ts` exports `createToolSchemaAnalyser()`. Category `optimisation`. Reads `ctx.tools` only.
- Rules, checked per top-level property in `inputSchema.properties`:

  | Rule | Evidence detail |
  |---|---|
  | Property without `description` | `list_orders.status has no description` |
  | Property without `type`, `enum`, `const`, `anyOf` or `oneOf` | `list_orders.status has no type` |
  | Tool named with a read verb (`get_`, `list_`, `search_`, `find_`, `fetch_`) without `annotations.readOnlyHint: true` | `list_orders has no readOnlyHint` |

- One finding per tool:

  | Field | Value |
  |---|---|
  | `target` | `{ kind: 'tool', name }` |
  | `urgency` | `low` |
  | `confidence` | `0.9` |
  | `evidence` | `tools`, ref `<tool>.inputSchema.properties.<param>` or `<tool>.annotations` |
  | `suggestion` | Describe each parameter in one line, give it a type, and mark read tools `readOnlyHint: true` |

- New fixture `mcp/loose-schema`: `healthy` with one change to `list_orders`. `status` loses its type (`z.unknown()`), and `readOnlyHint` is removed. Add it to `fixtures/README.md` and to the `diffFromHealthy` test.

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] `mcp/poorly-labelled` gives one finding, for `list_orders`, with three missing descriptions
- [x] `mcp/loose-schema` gives one finding, for `list_orders`, with a missing type and a missing `readOnlyHint`
- [x] `mcp/healthy` gives no findings, including `create_refund`, which has no annotations and isn't a read tool
- [x] `mcp/loose-schema` added, listed in `fixtures/README.md` and covered by the `diffFromHealthy` test
- [x] Typecheck, lint and tests pass
- [x] `tool-schema` row in `plans/MCP/OVERVIEW.md` matches the rules built

## Out of scope

- Free-text fields that should be enums: needs the values agents send, and `UsageEvent` stores only `argsHash`.
- Missing `required`: whether a parameter should be required is a judgement call. It moves to `tool-naming`, phase 3, which uses a model.
- Nested properties: the fixtures' schemas are flat. Add recursion when a fixture needs it.
