# `spec-drift` analyser

Branch: `feature/api-phase-2--spec-drift`, from `epic/api-phase-2`. Phase 2, ticket 31. Depends on [observation signals](../archive/api/ticket-30-observation-signals.md).

## What is the problem we are trying to solve?

When the API returns something the spec doesn't describe, a missing field, a changed type or an undocumented status, MCP tools that trust the spec break, and nothing reports it until a user hits it.

## Who is impacted?

AI agents calling tools bound to the drifted operation, and the maintainers of those tools.

## What is the proposed solution?

A rules analyser reports each probe response whose status or shape the newest spec doesn't describe, naming the tools bound to it. A missing field or changed type on a bound operation is `high`; an extra field is `low`, since it breaks nothing.

## Technical approach

- `src/api/analysers/spec-drift.ts`, category `compatibility`, from `ProbeSignal`s with `!documentedStatus` or a non-empty `shape`.

  | Rule | Urgency (bound / unbound) | Evidence |
  |---|---|---|
  | Documented field missing, or type changed | `high` / `medium` | `probe` ref `<collector> <operation> <lastSeen>`, the field location and both types |
  | Undocumented status | `high` / `medium` | the status and the documented ones |
  | Extra field not in the schema | `low` | the field location |

- One finding per operation, with every drifted field as evidence. Status `0` (unreachable) is never drift.
- Urgencies and confidence from `config/spec.yaml`.
- Suggestion: fix the spec or the API, and make the tool tolerate the missing field until then.
- Routes to `api-compatibility`, already in `ROUTES`.

## Definition of done

- [ ] Tests written first (TDD)
- [ ] `api/v1-drifted` yields exactly one `high` finding on `getOrder` naming `get_order` and `customer`
- [ ] `api/v1` with its recorded responses yields none; an unreachable probe yields none
- [ ] Typecheck, lint and the relevant tests pass
- [ ] API analysers table updated
