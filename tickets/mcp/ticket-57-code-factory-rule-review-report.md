# The code factory takes a rule review report

Branch: `feature/rule-review--code-factory-report`, from `epic/rule-review`. Step 3 of the [rule review plan](../../plans/MCP/RULE-REVIEW.md). Depends on [`runRuleReview`](ticket-56-run-rule-review.md).

## What is the problem we are trying to solve?

Rule review's findings name changes to this repo's `config/adapt.yaml`, but the code factory only takes adapt and spec reports. Without a route, every proposal would need a person to write the change, the fixture and the test.

## Who is impacted?

Whoever maintains the security analysers, and reviewers of the PRs rule review leads to.

## What is the proposed solution?

The code factory accepts a rule review report. Each finding becomes a work item for the `security-hardening` specialist on this repo. The change must come with an attack fixture and a test that flags it, while `healthy` stays at zero findings, and it updates the section's provenance.

## Technical approach

- `parseReport` in `src/code-factory/intake.ts` accepts `RuleReviewReport`, from `src/mcp/index.ts`.
- `ROUTES` gains `'rule-review': 'security-hardening'`. A new `memory/agents/security-hardening/skills/rule-review.md` says what the work item must contain: the config change, a fixture under `fixtures/`, a test, and the updated `provenance`.
- The tester's rerun for a `rule-review` work item runs the target analyser on the new fixture (the finding must appear) and on `healthy` (zero findings), not the rule review itself.
- The PR description quotes the source and the reason from the finding's evidence.

## Definition of done

- [ ] Tests written first (TDD) with fake models: a rule review finding gives one `security-hardening` work item whose commit touches `config/adapt.yaml`, a fixture and a test
- [ ] A change that leaves `healthy` with a finding fails the tester's check
- [ ] An adapt or spec report is handled exactly as before
- [ ] Typecheck, lint and the relevant tests pass
- [ ] CODE-FACTORY plan intake and routing sections updated
