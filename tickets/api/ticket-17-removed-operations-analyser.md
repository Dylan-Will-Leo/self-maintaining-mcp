# `removed-operations` analyser

Branch: `feature/api-phase-1--removed-operations`, from `epic/api-phase-1`. Phase 1, ticket 17 of 24. Depends on [`runSpecAgent`](ticket-15-run-spec-agent.md).

## What is the problem we are trying to solve?

When the company removes an operation, every tool that calls it fails on its next call. Nothing reports it.

## Who is impacted?

AI agents calling the affected tools, and the MCP server maintainers who have to remove or rework them.

## What is the proposed solution?

Report each operation in the spec snapshot that the new spec doesn't have, naming the tools bound to it.

## Technical approach

- `src/api/analysers/removed-operations.ts`, category `compatibility`, rules only. One finding per entry in `delta.removed`:
  - Target: `operation`, named by its `before` `operationId`, else its operation key.
  - Urgency: `critical` when a tool is bound to it, `medium` when none is. Confidence `1`.
  - Evidence:
    - `spec` at `/paths/<path>/<method>`, `removed`.
    - One `config` entry per bound tool: `api-bindings.yaml: <tool> calls <operation>`.
  - Suggestion: when bound, remove or rework the tools that call it; when unbound, nothing to change.
- A rename matched by operation key is never in `removed`, so it isn't reported here.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `v2-removed-endpoint` gives one `critical` finding on `deleteOrder` naming `delete_order`
- [ ] `api/v1` against itself, and `v2-renamed-operation`, give no finding
- [ ] `v2-removed-endpoint` with `delete_order` unbound gives `medium`
- [ ] Typecheck, lint and tests pass
