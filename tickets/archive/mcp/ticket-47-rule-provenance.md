# Rule provenance in `config/adapt.yaml`

Branch: `feature/adapt-phase-5--rule-provenance`, from `epic/adapt-phase-5`. Phase 5, ticket 47. Rule review ([ticket 50](ticket-50-mcp-spec-watch.md) and the [rule review plan](../../mcp/ticket-49-rule-review-plan.md)) depends on it.

## What is the problem we are trying to solve?

The security analysers encode rules from the MCP spec, RFC 9700 and OWASP, but nothing records which rule came from where or when someone last checked it. When the MCP spec changes, nobody can tell which analysers to revisit, and rule review has nothing to compare against.

## Who is impacted?

Whoever maintains the analysers, and the rule review agent that will keep them current.

## What is the proposed solution?

Decision: provenance lives in each `config/adapt.yaml` analyser section, beside the values it justifies, not in the plan's table. Each section names its basis and the date it was last reviewed. A check lists sections not reviewed in 180 days.

## Technical approach

- Each analyser section gains `provenance: { basis: string[]; reviewed: <YYYY-MM-DD> }`. `basis` entries are short references: `MCP spec 2025-06-18, authorization`, `RFC 9700 section 2.1`, `OWASP LLM Top 10 2025, LLM01`, or `measured on fixtures` for optimisation thresholds.
- `AdaptSettingsSchema` requires it. **Overrides may not touch it**: add it to the defaults-only keys in the strictness table.
- `listStaleRules(settings, clock, maxAgeDays)` in `src/mcp/adapt-settings.ts` returns the sections reviewed more than `maxAgeDays` ago. `npm run rules:stale` prints them; it's informational and never fails CI.
- Fill every section from the plan's analyser descriptions and the archived tickets. Where the basis is unclear, write `measured on fixtures` and leave a note in the PR for review.
- Remove "Rule provenance" from the phase 5 list and point the MCP analysers table at `config/adapt.yaml` for each analyser's basis.

## Definition of done

- [x] Tests written first (TDD): a section without provenance fails validation; an override touching it is rejected
- [x] `listStaleRules` with a fixed clock returns exactly the sections older than the limit
- [x] Every section in `config/adapt.yaml` has a basis and a review date
- [x] Typecheck, lint and the relevant tests pass
- [x] MCP plan phase 5 list and adapt settings design updated
