# Ignore judged findings on optimisation analysers

Branch: `feature/improvement-loop--ignored-findings`, from `epic/improvement-loop`. Step 2 of the [improvement loop plan](../../plans/MCP/IMPROVEMENT-LOOP.md).

## What is the problem we are trying to solve?

Some findings can't be tuned away with a threshold: a model finding, or a rule finding that would only go if the threshold also hid real ones. A server needs a way to stop seeing one finding it has judged without losing the rest.

## Who is impacted?

Maintainers who get the same judged finding every run.

## What is the proposed solution?

Each optimisation analyser section takes an `ignore` list of finding ids. Ignored findings leave `findings` and are listed under `## Ignored` in the report, so they stay visible. Security analysers have no `ignore` list: ignoring a security finding would make the check looser.

## Technical approach

- `section()` in `src/mcp/adapt-settings.ts` gains `ignore: string[]` (16 hex characters each, default `[]`) for optimisation sections only. A security section with `ignore` fails validation.
- An override may set it freely, like any optimisation value, and it appears in `overrides`.
- `runAdapt` moves findings whose id is on their analyser's list into a new `AdaptReport.ignored: { analyser; id; title }[]`, optional so older reports parse. `renderReport` adds `## Ignored`.
- The code factory never receives ignored findings.

## Definition of done

- [ ] Tests written first (TDD): an ignored id leaves `findings` and appears in `ignored`; other findings of the analyser stay
- [ ] `ignore` on a security section is rejected with its key path
- [ ] `healthy` still yields zero findings and an empty `ignored`
- [ ] Typecheck, lint and the relevant tests pass
- [ ] MCP `## Types`, the adapt settings design and the report format updated
