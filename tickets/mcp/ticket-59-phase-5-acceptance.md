# Check adapt phase 5 end to end

Branch: `feature/rule-review--phase-5-acceptance`, from whichever of `epic/improvement-loop` and `epic/rule-review` finishes last, with the other merged into `main` first. Closes phase 5 of the [MCP plan](../../plans/MCP/OVERVIEW.md#steps). Depends on tickets 51 to 58.

## What is the problem we are trying to solve?

The MCP plan says the area isn't finished until all seven phase 5 items are built or dropped, and that acceptance is ticketed once the improvement loop and rule review build tickets exist. They now exist, and nothing checks the seven items together.

## Who is impacted?

Reviewers of the last phase 5 epic PR, and anyone relying on the MCP area being finished.

## What is the proposed solution?

One end-to-end test across the phase 5 features, and the plan updated to say each of the seven items is built or dropped.

## Technical approach

- `src/mcp/phase-5.e2e.test.ts`:
  1. `runAdapt` on `healthy` with `neighbours.yaml`, a priced fake model and `http.sessionAuth: per-request` gives zero findings and a `cost` block.
  2. A model step that fails gives a dead letter; `replay` on it with a working fake model merges its findings.
  3. Two `false-positive` verdicts on an `overused-tools` finding give one `runImprovementLoop` proposal that removes it and no other finding.
  4. `runRuleReview` on a recorded changelog gives one `security-hardening` finding, and the code factory turns it into one work item.
  5. Every `config/adapt.yaml` section has provenance, and `listStaleRules` with the test clock returns none.
- Mark phase 5 done in the MCP plan, with each item's ticket.

## Definition of done

- [ ] The test above passes
- [ ] `healthy` yields zero findings with every phase 5 feature on
- [ ] MCP `## Steps` phase 5 says each of the seven items is built or dropped, with its ticket
- [ ] Tickets 48 and 49 are reviewed by a person and archived, or the plan says why not
- [ ] Typecheck, lint, build and the relevant tests pass
