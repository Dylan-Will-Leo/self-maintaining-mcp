# `runImprovementLoop`: propose overrides from finding feedback

Branch: `feature/improvement-loop--run-improvement-loop`, from `epic/improvement-loop`. Step 3 of the [improvement loop plan](../../plans/MCP/IMPROVEMENT-LOOP.md). Depends on [finding feedback](ticket-51-finding-feedback.md) and [ignored findings](ticket-52-ignored-findings.md).

## What is the problem we are trying to solve?

Feedback is recorded, but nothing turns it into settings. Someone has to read every verdict and work out which threshold to move, by how much, and what else the change would hide.

## Who is impacted?

Whoever runs the adapt agent and keeps each server's `adapt.yaml`.

## What is the proposed solution?

`runImprovementLoop` reads each server's latest verdicts, reports and dead letters, and proposes the smallest override that removes the judged findings and nothing else. Security false positives and repeated prompt failures are listed for a person, never turned into overrides.

## Technical approach

- `src/mcp/improvement-loop.ts`, with the contract and types in the plan.
- `TUNING` in code: for each optimisation analyser with a rule threshold, the key, the direction that loosens it and a bound. It defines the search, not its values, so it stays in code.
- For each candidate value, rerun the analyser's rules over each report's window with `runAnalyserStep(ctx, analyser, 'rules', ...)` and the candidate settings. Keep the first candidate that removes every judged finding and no other.
- Otherwise, propose adding the judged ids to `ignore`.
- Each server's new override text goes through `parseAdaptSettings(defaults, override)`. A proposal that fails is dropped and listed with the reason.
- New `improvement-loop` section in `config/adapt.yaml`, defaults only, with provenance: `reports`, `minVerdicts`, `deadLetterThreshold`.
- Fixture: a server folder with 4 reports from `logs/overused-tool` and two `wont-fix` verdicts on `overused-tools` findings.

## Definition of done

- [ ] Tests written first (TDD): the fixture yields one `tune` proposal on `overused-tools` `share` that removes exactly the judged findings
- [ ] A judged model finding yields an `ignore` proposal; a `false-positive` on a security finding yields `rulesToReview` and no proposal
- [ ] A server with no feedback yields no proposals, and the model is never called
- [ ] Typecheck, lint and the relevant tests pass
- [ ] Improvement loop plan updated with anything the build changed
