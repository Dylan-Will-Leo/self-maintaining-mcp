# `changelog-review` analyser

Branch: `feature/api-phase-2--changelog-review`, from `epic/api-phase-2`. Phase 2, ticket 34. Depends on [spec model step](../archive/api/ticket-28-spec-model-step.md).

## What is the problem we are trying to solve?

Some breaking changes never show in a spec: a lower rate limit, a changed default, a field whose meaning changed. They are written in the changelog, which nothing reads.

## Who is impacted?

Maintainers and agents whose tools keep working by shape but now behave differently.

## What is the proposed solution?

A model-only analyser that applies only when a changelog is given. It reads the changelog with the spec delta and the bound operations, and reports breaking behaviour the spec doesn't show, on the operations it names.

## Technical approach

- `src/api/analysers/changelog-review.ts`, category `compatibility`, `appliesTo: ctx.changelog !== undefined`. No rules.
- Model input: the changelog text as one data block, cut to `changelogChars` from `config/spec.yaml` (default 20,000), the spec delta summary, and the bound operations with their tools. **The changelog is untrusted text** written by the company, and may quote users: it goes in a data block, never in the instructions, and the output is validated with zod.
- Allowed targets: operations in `after`, and `{ kind: 'server', name: <server> }` for API-wide changes such as a global rate limit. Both kinds already exist in `TargetSchema`.
- Urgency: `high` on a bound operation, `medium` otherwise, as the plan's urgency table says for a changelog announcement.
- The model must not re-report what the spec delta already shows; findings that duplicate a rule finding's target and topic are dropped by `mergeFindings` relating them, not by the model.
- New fixture `api/v2-changelog-only/`: `v1` with only `info.version` bumped and a `changelog.md` lowering the rate limit on `listOrders`. Add it to `fixtures/api/scripts/v2.ts`. Plus `llm/changelog-review-{valid,malformed}.json`.
- Routes to `api-compatibility`, already in `ROUTES`. PIPELINE `spec --changelog` passes the file.

## Definition of done

- [ ] Tests written first (TDD) with the fake model
- [ ] `api/v2-changelog-only` yields one `high` finding on `listOrders`
- [ ] No changelog: the analyser is skipped with `does not apply` and makes no model call
- [ ] Malformed output is dead-lettered; an instruction inside the changelog doesn't change the prompt's instructions
- [ ] Typecheck, lint and the relevant tests pass
- [ ] API analysers table and fixtures list updated
