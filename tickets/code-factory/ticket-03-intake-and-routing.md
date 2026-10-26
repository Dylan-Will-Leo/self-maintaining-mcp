# Intake and routing

Branch: `feature/code-factory--intake-and-routing`, from `epic/code-factory`. Ticket 3 of 17. Depends on [fixtures](../archive/code-factory/ticket-02-fixtures.md).

## What is the problem we are trying to solve?

An adapt report is a flat list of findings. The code factory needs units of work: related findings on one target, given to the one specialist that knows how to fix them, in urgency order. Findings that need a person must never reach a coding agent.

## Who is impacted?

Every later ticket, and anyone reading the PR to see what was and wasn't changed.

## What is the proposed solution?

Turn validated reports into ordered work items, each routed to a specialist, plus a list of findings left for a person.

## Technical approach

- `src/code-factory/routing.ts`: `ROUTES`, one table from analyser name to a `SpecialistName` or `'needs-person'`, matching the specialists table in the [plan](../../plans/CODE-FACTORY/OVERVIEW.md#specialists). It covers the `MCP` analysers now. `API` analysers join in tickets 12 and 13.
- `src/code-factory/intake.ts` exports `buildWorkItems(reports)`:
  - It parses each report with `AdaptReportSchema`, and throws `InvalidReport` naming the report and the zod path.
  - Findings on one target that route to the same specialist become one `WorkItem`, rule and model findings together. Its `id` hashes the sorted finding ids. Its `urgency` is the highest of its findings.
  - Work items are sorted by urgency, then id, so a run is deterministic.
  - It returns `{ workItems, needsPerson, deadLetters }`. `deadLetters` are the report's own, listed in the PR as findings that may be missing.
- Pure functions: no git, model or network.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] Every name in `ANALYSER_NAMES` routes to exactly one specialist or to `needs-person`
- [ ] `reports/healthy.json` gives zero work items and nothing for a person
- [ ] `reports/loose-schema.json` gives one `tool-design` work item on `list_orders`, and the `rug-pull` finding under `needsPerson`
- [ ] Two findings on one target merge into one work item, and two targets give two (`it.each`)
- [ ] An invalid report throws `InvalidReport` with the zod path
- [ ] Typecheck, lint and tests pass
- [ ] `WorkItem` and the routing rule in `plans/CODE-FACTORY/OVERVIEW.md` match what was built

## Out of scope

- Dropping findings by urgency or confidence: every finding becomes a work item for now. Filtering comes later in the pipeline.
