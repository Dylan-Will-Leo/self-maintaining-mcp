# `unused-permissions` analyser

Branch: `feature/adapt-phase-1--unused-permissions-analyser`, from `epic/adapt-phase-1`. Phase 1, ticket 8 of 10. Depends on [run adapt](../archive/mcp/ticket-02-run-adapt.md).

## What is the problem we are trying to solve?

Grants for users who never call the server, and scopes for tools that no longer exist, widen the attack surface for nothing. They pile up because nobody checks them against real usage.

## Who is impacted?

MCP server maintainers and their security reviewers.

## What is the proposed solution?

Flag grants whose user made no calls in the window, and scopes that name a tool missing from `tools/list`.

## Technical approach

- `src/mcp/analysers/unused-permissions.ts` exports `createUnusedPermissionsAnalyser(options?: { minWindowDays?: number })`, default `7`. Category `security`.
- `appliesTo`: the window is at least `minWindowDays` long.
- Rules. Both rules for one user go into one finding:

  | Rule | Urgency | Evidence |
  |---|---|---|
  | `signals.users` has no entry for the grant's `userId` | `medium` | `logs`, ref `<from>..<to>`, detail `0 calls in N days` |
  | A scope `tools:<name>` names a tool not in `ctx.tools` | `low` | `permissions`, ref `grants[i].scopes`, detail `tools:cancel_order: no such tool` |

- `target` is `{ kind: 'grant', name: userId }`. `confidence` is `0.9` for the first rule and `1` for the second.
- Unused individual scopes, for example `alice` never calling `delete_order`, are not flagged. They would duplicate `unused-tools` on `logs/unused-tool`, and per-scope usage is noisy over short windows.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `config/unused-grant` + `logs/healthy` gives exactly one `medium` finding, for `bob`
- [ ] `config/healthy` + `logs/healthy` and `config/healthy` + `logs/unused-tool` give no findings
- [ ] A scope for a tool that doesn't exist gives a `low` finding (inline permission file)
- [ ] Typecheck, lint and tests pass
- [ ] Plan row for `unused-permissions` updated if the rules changed
