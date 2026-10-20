# `expired-permissions` analyser

Branch: `feature/adapt-phase-1--expired-permissions-analyser`, from `epic/adapt-phase-1`. Phase 1, ticket 6 of 10. Depends on [run adapt](../archive/mcp/ticket-02-run-adapt.md).

## What is the problem we are trying to solve?

Expired grants stay in `permissions.yaml` and make the file harder to audit. Worse, if calls succeed under an expired grant, the usage middleware isn't enforcing the permission file. That's an authorization bypass.

## Who is impacted?

MCP server maintainers and their security reviewers.

## What is the proposed solution?

Flag every grant whose `expires` is in the past. Raise it to critical when the usage log shows `ok` calls by that user after the expiry.

## Technical approach

- `src/mcp/analysers/expired-permissions.ts` exports `createExpiredPermissionsAnalyser()`. Category `security`.
- `appliesTo`: at least one grant has `expires`.
- A grant is expired when `expires` is before `deps.clock()`.
- One finding per expired grant:

  | Field | Value |
  |---|---|
  | `target` | `{ kind: 'grant', name: userId }` |
  | `urgency` | `critical` if any `ok` event for that user is later than `expires`, else `medium` |
  | `confidence` | `1` |
  | `evidence` | `permissions`, ref `grants[i].expires`, detail `expired 2026-08-01`. When critical, also `logs`, ref `<first ts>..<last ts>`, detail `N calls accepted after expiry` |
  | `suggestion` | Remove or renew the grant. When critical, also check that `withUsage` wraps every tool |

## Definition of done

- [ ] Tests written first (TDD) and passing, with a fixed clock at `2026-10-01T00:00:00Z`
- [ ] `config/expired-grant` + `logs/healthy` gives exactly one `critical` finding, for `alice`, with both evidence lines
- [ ] `config/expired-grant` + a log with no `alice` events gives one `medium` finding
- [ ] `config/healthy` + `logs/healthy` gives no findings
- [ ] A grant expiring after the clock gives no finding
- [ ] Typecheck, lint and tests pass
