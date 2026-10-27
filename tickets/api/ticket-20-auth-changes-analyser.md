# `auth-changes` analyser

Branch: `feature/api-phase-1--auth-changes`, from `epic/api-phase-1`. Phase 1, ticket 20 of 24. Depends on [`runSpecAgent`](ticket-15-run-spec-agent.md).

## What is the problem we are trying to solve?

An operation that moves from an API key to OAuth, or a base URL that's dropped from `servers`, fails every call the MCP server makes, however good its requests are. Nothing reports it.

## Who is impacted?

AI agents whose calls start returning `401`, and the maintainers who have to change how the MCP server authenticates.

## What is the proposed solution?

Report each operation whose security requirements changed, and each server URL the new spec removed.

## Technical approach

- `src/api/analysers/auth-changes.ts`, category `compatibility`, rules only.
- One finding per `delta.matched` entry with `security` changes:
  - Urgency `critical` when bound, `medium` when not. Confidence `1`.
  - Evidence: the requirement sets before and after, then one `config` entry per bound tool.
- One finding per removed `servers` URL:
  - Target `server`, named by the URL.
  - Urgency `critical`, confidence `0.7`: we can't tell from the spec which URL the MCP server calls.
  - An added URL widens and isn't reported.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `v2-auth-changed` gives one `critical` finding on `getOrder` naming `create_refund` and `get_order`
- [ ] A spec with the sandbox server URL removed (inline) gives one `server` finding with confidence `0.7`
- [ ] `api/v1` against itself, and every other `v2-*` fixture, give no finding
- [ ] Typecheck, lint and tests pass
