# `breaking-requests` analyser

Branch: `feature/api-phase-1--breaking-requests`, from `epic/api-phase-1`. Phase 1, ticket 18 of 24. Depends on [`runSpecAgent`](ticket-15-run-spec-agent.md).

## What is the problem we are trying to solve?

When an operation starts accepting less, such as a new required field or a narrower type, the requests a tool already sends are rejected. Nothing reports which tools now send invalid requests.

## Who is impacted?

AI agents whose tool calls start returning `400` or `422`.

## What is the proposed solution?

Report each matched operation whose parameters or request body narrowed, with one evidence entry per change.

## Technical approach

- `src/api/analysers/breaking-requests.ts`, category `compatibility`, rules only. It reads `parameters` and `requestBody` on each `delta.matched` entry.
- Breaking changes:
  - `removed`;
  - `required`, and `added` when the field is required;
  - `type-changed`;
  - `enum-removed`;
  - the body itself becoming required.
- One finding per operation:
  - Urgency `critical` when bound, `medium` when not. Confidence `1`.
  - Evidence: one `spec` entry per breaking change, `<location>: <before> → <after>`, then one `config` entry per bound tool.
  - Title and suggestion name the first change, as in the plan's `createRefund` example.
- Widening changes (`optional`, optional `added`, `enum-added`) are left to `new-fields`.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `v2-required-field` gives one `critical` finding on `createRefund` naming `create_refund`, matching the plan's example
- [ ] `v2-unbound-change` gives one `medium` finding on `deleteOrder`
- [ ] `api/v1` against itself, `v2-new-field` and `v2-enum-changes` give no finding
- [ ] A request enum value removed (an inline spec) gives `enum-removed` evidence
- [ ] Typecheck, lint and tests pass
