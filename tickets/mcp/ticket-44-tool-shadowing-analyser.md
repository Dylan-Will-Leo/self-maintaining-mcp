# `tool-shadowing` analyser

Branch: `feature/adapt-phase-5--tool-shadowing`, from `epic/adapt-phase-5`. Phase 5, ticket 44. Independent. Needs PIPELINE ticket 01 for the server folder to hold `neighbours.yaml`, but its tests don't.

## What is the problem we are trying to solve?

Clients load tools from several MCP servers at once. When two servers expose the same or a near-identical tool name, such as `search` or `get_order`, the agent picks the wrong one, and a malicious server can shadow a trusted tool on purpose. The adapt agent sees only its own server, so it can't tell.

## Who is impacted?

AI agents using our server beside others, and the users whose calls go to the wrong server.

## What is the proposed solution?

Decision: build it, from a maintained list. The server folder holds an optional `neighbours.yaml`: the other servers the server's clients commonly use, with their tool names. `tool-shadowing` flags our tools whose names equal or nearly equal a neighbour's, and suggests a distinguishing prefix. With no `neighbours.yaml` it doesn't apply.

## Technical approach

- `NeighboursSchema` in `src/mcp/neighbours.ts`: `{ servers: { name: string; tools: string[] }[] }`. Names only, no descriptions, so the list is cheap to keep current.
- `AdaptContext.neighbours?: Neighbours`. PIPELINE's `loadServerFolder` reads `neighbours.yaml` when present.
- `src/mcp/analysers/tool-shadowing.ts`, category `optimisation`, rules only:
  - Equal names after lower-casing and stripping `_` and `-`: `medium`.
  - Names within edit distance `maxDistance` (default 1) once normalised, and at least `minLength` (default 6) long: `low`.
  - Target `{ kind: 'tool', name }`, evidence `config` ref `neighbours.yaml` naming the neighbour server and tool.
- Settings section in `config/adapt.yaml`; optimisation, so overridable.
- Routes to `tool-design` in `ROUTES` (`src/code-factory/routing.ts`); its routing test covers the new name.
- Fixture `config/neighbours/neighbours.yaml`: one server with `get_order`, one with `list_order`.
- Add **Neighbours file** to the glossary.

## Definition of done

- [ ] Tests written first (TDD)
- [ ] `config/neighbours` with `mcp/healthy` yields one `medium` finding on `get_order` and one `low` on `list_orders`
- [ ] No `neighbours.yaml`: skipped with `does not apply`; `healthy` stays at zero findings
- [ ] `ROUTES` maps `tool-shadowing` to `tool-design`
- [ ] Typecheck, lint and the relevant tests pass
- [ ] MCP plan scope, analysers table and phase 5 list updated; glossary updated
