# `undocumented-operations` analyser

Branch: `feature/api-phase-2--undocumented-operations`, from `epic/api-phase-2`. Phase 2, ticket 33. Depends on [observation signals](ticket-30-observation-signals.md) and [spec model step](ticket-28-spec-model-step.md).

## What is the problem we are trying to solve?

Endpoints often go live before they're documented. Gateway traffic shows them, but `new-operations` reads only the spec, so the MCP server learns of them only once the spec catches up.

## Who is impacted?

Maintainers who want their MCP server to cover what the API already serves.

## What is the proposed solution?

A hybrid analyser. Rules report each method and path in gateway traffic that no spec operation matches, above a minimum count. The model step suggests what the endpoint likely does and whether a tool should wait for the spec.

## Technical approach

- `src/api/analysers/undocumented-operations.ts`, category `coverage`, from `TrafficSignal`s with no `operation`.
- Rules: `count >= minCalls` (default 20 in `config/spec.yaml`) and at least one `2xx`. A path of only `4xx` is clients guessing, not an endpoint. Target `{ kind: 'operation', name: '<METHOD> <path>' }`, urgency `low`, evidence `traffic` with count, statuses and first and last hour.
- Model step: gets each undocumented path with its counts and statuses, the neighbouring documented operations and the current tools. Suggests asking the API owner to document it, or a tool once it is. Never suggests calling an undocumented endpoint from a tool.
- Fixtures: `gateway/undocumented-path.jsonl` exists; add `llm/undocumented-operations-{valid,malformed}.json`.
- The model step's targets aren't spec operations, so `SpecModelStep` gains an optional `target(name, ctx)` that resolves an allowed name; the default stays an operation in either spec. `input` also receives the `ObservationSignals`, for the call counts.
- Routes to `api-coverage`, already in `ROUTES`. The specialist should treat these as needing the spec first; note it in `memory/agents/api-coverage/skills/` as a new `undocumented-operations.md`.

## Definition of done

- [x] Tests written first (TDD) with the fake model
- [x] `gateway/undocumented-path.jsonl` yields one rule finding on `GET /orders/{}/history` and one model finding
- [x] `gateway/healthy.jsonl` yields none; a path seen only with `404` yields none
- [x] Typecheck, lint and the relevant tests pass
- [x] API analysers table updated; `api-coverage` skill added
