# `api-compatibility` specialist

Branch: `feature/code-factory-phase-1--api-compatibility-specialist`, from `epic/code-factory-phase-1`. Ticket 12 of 17. Depends on [review loop and budget](ticket-07-review-loop-and-budget.md), and on `API` steps 1 to 5: `runSpecAgent`, the spec report and the `api/` fixtures.

## What is the problem we are trying to solve?

When the API an MCP server wraps changes, its tools break: a removed operation, a new required field, a changed auth scheme. The spec agent reports these, but nothing adapts the server.

## Who is impacted?

Everyone using the MCP server, whose tool calls fail until it catches up with the API.

## Why it's important or urgent?

Breaking changes on bound operations are `critical`: tool calls fail as soon as the API ships.

## What is the proposed solution?

A specialist that updates the MCP server's tools and `api-bindings.yaml` to the new API spec, and moves the spec snapshot forward once the server has fully caught up.

## Technical approach

- Intake parses spec reports with the spec report schema. `ROUTES` gains the eight compatibility analysers.
- `memory/agents/api-compatibility/SKILL.md`, plus one skill per analyser:
  - `removed-operations`, `breaking-requests`, `breaking-responses`, `auth-changes`;
  - `deprecated-operations`, `renamed-operations`, `changelog-review`, `spec-drift`.
- Playbook rules:
  - Keep a tool's name when the operation is only renamed.
  - Mirror enum changes in the server's schemas.
  - Never change the API spec. We only read it.
- **`api-snapshot.yaml` moves to the new spec only when every finding from that spec report was committed or left for a person.** Otherwise it stays, and the PR says which findings are still open.
- The tester's rerun uses `runSpecAgent` with the new spec as both `before` and `after`, and the changed server's bindings and tools. The spec analysers read only specs and bindings, never the server's code, so a rerun from the old spec would report a fixed finding again. Against the new spec, a binding to a removed or renamed operation throws `InvalidBindings`. For request, response and auth changes the tester's test is the proof.
- Report fixtures: one per `api/v2-*` fixture.

## Out of scope

- `v2-removed-response-field`, `v2-changed-type` and `v2-enum-changes` end to end. `mcp/healthy` serves its own data rather than calling the API, so a response change has nothing to adapt. Each also gives two work items, on `getOrder` and `listOrders`, fixed by one change to the shared `Order` type, so the second can't show a failing test.
- `v2-auth-changed` commits nothing: a new OAuth client needs a person, so the specialist leaves it for one.

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] Each `api/v2-*` breaking fixture in scope gives one commit, and rerunning `runSpecAgent` against the new spec no longer reports its finding (`it.each`): `v2-removed-endpoint`, `v2-required-field`, `v2-renamed-operation`, `v2-deprecated-endpoint`. `v2-auth-changed` is left for a person
- [x] A run where every finding is committed moves `api-snapshot.yaml` to the new spec in the same PR
- [x] A run with a dead-lettered finding leaves `api-snapshot.yaml` unchanged and lists the open finding
- [x] No commit changes a file under the API spec's source
- [x] Every API compatibility analyser name routes to `api-compatibility`
- [x] Typecheck, lint and tests pass
- [x] The snapshot rule in `plans/CODE-FACTORY/OVERVIEW.md` matches what was built
