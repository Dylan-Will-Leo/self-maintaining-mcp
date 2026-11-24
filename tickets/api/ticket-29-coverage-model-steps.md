# Model steps for `new-operations` and `new-fields`

Branch: `feature/api-phase-2--coverage-model-steps`, from `epic/api-phase-2`. Phase 2, ticket 29. Depends on [spec model step](../archive/api/ticket-28-spec-model-step.md).

## What is the problem we are trying to solve?

`new-operations` and `new-fields` list every addition with a generic suggestion. A maintainer, or the `api-coverage` specialist, still has to judge whether a new operation deserves a new task-shaped tool or extends an existing one, and which new fields are worth exposing.

## Who is impacted?

The `api-coverage` specialist, which turns these findings into tools, and maintainers reading the spec report.

## What is the proposed solution?

Each analyser gets a model step. `new-operations` suggests a new task-shaped tool or an existing tool to extend, by name. `new-fields` says which fields are worth exposing on which tool, and which to skip.

## Technical approach

- `new-operations` model step input: each added operation's method, path, summary, parameters and response fields, and the current tools' names, descriptions and bindings. Allowed targets: the added operations.
- `new-fields` model step input: each rule finding's field with its operation, and the bound tools' input schemas. Allowed targets: the operations the rules reported.
- Model findings never replace rule findings: the rule finding lists the addition, the model finding gives the judgement. Both stay `low`.
- Prompts in `src/api/prompts/new-operations.ts` and `new-fields.ts`, with snapshots like `src/mcp/prompts/__snapshots__/`.
- Fixtures: `llm/new-operations-{valid,malformed}.json`, `llm/new-fields-{valid,malformed}.json`.

## Definition of done

- [ ] Tests written first (TDD) with the fake model
- [ ] `api/v2-added-endpoint` and `api/v2-new-field` each yield their rule finding plus one model finding
- [ ] Malformed output is dead-lettered and the rule findings stay
- [ ] `api/v1` makes no model call
- [ ] Typecheck, lint and the relevant tests pass
- [ ] API analysers table updated
