# `runRuleReview`: draft rule proposals from changed sources

Branch: `feature/rule-review--run-rule-review`, from `epic/rule-review`. Step 2 of the [rule review plan](../../plans/MCP/RULE-REVIEW.md). Depends on [`collectRuleSources`](ticket-55-rule-sources-collector.md).

## What is the problem we are trying to solve?

A changed source tells nobody what to change. Someone has to read a spec changelog or advisory and map it to analyser rules by hand.

## Who is impacted?

Whoever maintains the security analysers.

## What is the proposed solution?

A model step reads each changed document beside the security analysers' settings and provenance, and drafts proposals: stricter values, new patterns, or new rules. Code checks every proposal before it goes anywhere.

## Technical approach

- `src/mcp/rule-review.ts`: `runRuleReview(documents, deps)`, `RuleProposalSchema`, `RuleReviewReport`, as in the plan.
- Prompt in `src/mcp/prompts/rule-review.ts`, built like the analyser prompts, with the document in a `<data>` block and `DATA_RULES`. Versioned and snapshotted.
- Checks after zod: the `quote` appears verbatim in the document; a `stricter-value` passes the strictness table (export the direction check from `src/mcp/adapt-settings.ts`); a `new-pattern` compiles with the pattern rules of `adapt-settings.ts`. A failing proposal goes in `dropped` with the reason.
- `stricter-value` and `new-pattern` become `Finding`s: `analyser: 'rule-review'` (added to `ANALYSER_NAMES`), `category: 'security-hardening'`, target `{ kind: 'config', name: 'analysers.<analyser>.<key>' }`, the quote as evidence. `new-rule` goes in `tickets`.
- The model call, repair and dead letter use `requestModelFindings`' machinery with its own schema; usage feeds `cost`.
- LLM fixtures: `fixtures/llm/rule-review-valid.json` and `-malformed.json`.

## Definition of done

- [ ] Tests written first (TDD) with the fake model: a valid proposal on a recorded changelog becomes one finding; a quote not in the document, a looser value and a pattern that doesn't compile are dropped with their reasons
- [ ] Malformed output after one repair becomes a dead letter; no changed documents means no model call
- [ ] Typecheck, lint and the relevant tests pass
- [ ] MCP `## Types` and the rule review plan updated
