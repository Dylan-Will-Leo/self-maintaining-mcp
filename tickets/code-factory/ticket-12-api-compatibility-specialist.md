# `api-compatibility` specialist

Branch: `feature/code-factory--api-compatibility-specialist`, from `epic/code-factory`. Ticket 12 of 17. Depends on [review loop and budget](../archive/code-factory/ticket-07-review-loop-and-budget.md), and on `API` steps 1 to 5: `runSpecAgent`, the spec report and the `api/` fixtures.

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
- The tester's rerun uses `runSpecAgent` with the new spec as `after` and the changed server's bindings.
- Report fixtures: one per `api/v2-*` fixture.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] Each `api/v2-*` breaking fixture gives one commit, and rerunning `runSpecAgent` no longer reports its finding (`it.each`)
- [ ] A run where every finding is committed moves `api-snapshot.yaml` to the new spec in the same PR
- [ ] A run with a dead-lettered finding leaves `api-snapshot.yaml` unchanged and lists the open finding
- [ ] No commit changes a file under the API spec's source
- [ ] Every API compatibility analyser name routes to `api-compatibility`
- [ ] Typecheck, lint and tests pass
- [ ] The snapshot rule in `plans/CODE-FACTORY/OVERVIEW.md` matches what was built
