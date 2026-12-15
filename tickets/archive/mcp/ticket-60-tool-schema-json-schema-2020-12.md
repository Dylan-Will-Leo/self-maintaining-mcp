# `tool-schema` accepts every JSON Schema 2020-12 way to type a parameter

Branch: `feature/adapt-phase-6--tool-schema-json-schema-2020-12`, from `epic/adapt-phase-6`. Step 1 of the [MCP spec 2026-07-28 plan](../../../plans/MCP/SPEC-2026-07-28.md).

## What is the problem we are trying to solve?

`tool-schema` counts a parameter as typed only when it has `type`, `enum`, `const`, `anyOf` or `oneOf` (`TYPE_KEYWORDS`). A parameter typed by `$ref`, `allOf`, `if`/`then` or `not` is reported as having no type. The 2026-07-28 spec allows any JSON Schema 2020-12 keyword in `inputSchema`, with `$ref` resolution, so these are false positives.

## How to reproduce?

1. Give a tool in a fixture server an `inputSchema` with `properties: { order: { $ref: '#/$defs/Order', description: 'The order' } }` and an `Order` in `$defs`.
2. Run `runAdapt` with `tool-schema`.
3. Expected: no finding. Actual: "`order` has no type".

## Who is impacted?

Maintainers of servers with shared schema definitions, who get a finding they can't act on.

## What is the proposed solution?

A parameter counts as typed when it has a type keyword, or a `$ref` that resolves inside the schema, or an `allOf`, `if` or `not` whose branches are typed. A `$ref` that doesn't resolve is a new problem in the same finding.

## Technical approach

- `src/mcp/analysers/tool-schema.ts`: replace the `TYPE_KEYWORDS` check with `isTyped(schema, root)`, following local `$ref`s (`#/...` only) with a depth limit, so a cycle can't hang the analyser.
- The depth limit goes in `config/adapt.yaml` `tool-schema` as `maxRefDepth`. `tool-schema` isn't a security analyser, so the strictness table, which only limits security overrides, needs no direction.
- Remote `$ref`s (`https://…`) are never fetched. They don't count as "no type", but each is an evidence line of its own. The spec (basic, JSON Schema Usage, `$ref` Resolution) says implementations must not fetch them by default and should reject a schema with an external `$ref` they can't resolve, so a client may refuse the tool. The finding keeps `tool-schema`'s `low` urgency.
- A `$ref` chain longer than `maxRefDepth`, or a loop, is an evidence line too, as is a local `$ref` that doesn't resolve.
- Provenance: cite `MCP spec 2026-07-28, server tools, input schema` and set `reviewed`.
- A fixture: `mcp/schema-refs` with a typed `$ref`, an `allOf`, a broken `$ref` and a cycle.

## Definition of done

- [x] Tests written first (TDD) and passing: `$ref`, `allOf`, `if`/`then` and `not` parameters aren't flagged; a broken `$ref` is; a cycle ends at the depth limit
- [x] `healthy` and every other `tool-schema` test give the same findings as before
- [x] Report fixtures regenerated with `npm run fixtures:reports`, if any change: none changed
- [x] Typecheck, lint and the relevant tests pass
- [x] MCP plan's `tool-schema` row and the spec plan updated. `spec-watch.test.ts` no longer lists `tool-schema` as stale
