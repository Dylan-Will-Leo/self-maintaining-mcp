# Central spec agent settings: `config/spec.yaml`

Branch: `feature/api-phase-2--spec-settings`, from `epic/api-phase-2`. Phase 2, ticket 27, first. Every other phase 2 ticket depends on it.

## What is the problem we are trying to solve?

Phase 1 thresholds are constants and factory options scattered across `src/api/analysers/`: a `CONFIDENCE` per file, `sunsetWithinDays` in `deprecated-operations`, the pairing options in `renamed-operations`. Phase 2 adds thresholds for drift, traffic counts and the model. The plan left open whether they move to a central file, as `config/adapt.yaml` does for `MCP`. Adding phase 2 analysers first would double the work.

## Who is impacted?

Whoever tunes the spec agent, and every phase 2 analyser ticket.

## What is the proposed solution?

Decision: yes. Every tunable spec agent value lives in `config/spec.yaml`, validated by `SpecSettingsSchema`, with sections per analyser and `model` and `report` sections, like `config/adapt.yaml`. Phase 1 behaviour doesn't change: the file holds today's values.

## Technical approach

- `src/api/spec-settings.ts`: `SpecSettingsSchema`, `parseSpecSettings(defaults, override?)`. Same bounds rules as `AdaptSettings` for labels and model limits; reuse what `src/mcp/adapt-settings.ts` already shares through `src/shared/` and move to shared anything both now need.
- One section per analyser: `enabled`, `urgency` per rule where the plan's urgency table allows a choice, `confidence`, and its thresholds (`deprecated-operations.sunsetWithinDays: 30`).
- `phase1SpecAnalysers(settings)` builds each analyser from its section. `runSpecAgent` lists a disabled analyser in `skipped` with `disabled in spec.yaml`.
- **No server override yet.** API findings are compatibility findings: loosening one per server hides a breaking change. Overrides wait for a company that needs one.
- Rename the plan's open question to a decision, and document the file under `## Contracts`.

## Definition of done

- [ ] Tests written first (TDD) and passing: every phase 1 fixture report is unchanged, byte for byte, built from `config/spec.yaml`
- [ ] An invalid value names the key; `enabled: false` lands in `skipped`
- [ ] No `CONFIDENCE` constant or threshold option left in `src/api/analysers/`
- [ ] Typecheck, lint and the relevant tests pass
- [ ] API plan: open question closed, `config/spec.yaml` contract added; `.claude/CLAUDE.md` layout lists the file
