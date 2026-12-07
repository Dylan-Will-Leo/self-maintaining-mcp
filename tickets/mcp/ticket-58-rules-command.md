# The `rules` command

Branch: `feature/rule-review--rules-command`, from `epic/rule-review`. Step 4 of the [rule review plan](../../plans/MCP/RULE-REVIEW.md). Depends on [`collectRuleSources`](ticket-55-rule-sources-collector.md) and [`runRuleReview`](ticket-56-run-rule-review.md).

## What is the problem we are trying to solve?

The spec watch, the collector and the model step are separate functions. A schedule needs one command that runs them in order and leaves a report the code factory can take.

## Who is impacted?

Whoever schedules the agents on this repo.

## What is the proposed solution?

`self-maintaining-mcp rules [--settings <file>]` runs the spec watch, collects the changed sources, reviews them and writes `rule-review/reports/<date>-rules.{json,md}`. Its JSON summary lists the stale analysers, the proposal counts and anything that failed.

## Technical approach

- `src/pipeline/commands/rules.ts`, registered in `src/bin.ts`. Reads and writes `rule-review/sources.json`. Model and price from `loadAgentConfig`, as `adapt` does.
- `renderRuleReviewReport` in `src/mcp/` for the Markdown: stale analysers, findings, ticket drafts, dropped proposals and the cost line.
- Exits `1` when a source or the model step failed, `0` otherwise, including when nothing changed.
- The state file is written only after the report, so a failed run re-reads its sources next time.

## Definition of done

- [ ] Tests written first (TDD) with a fake `fetch` and the fake model: one changed fixture source gives a report with its finding and an updated state file
- [ ] Nothing changed gives a report with no findings and no model call; a failed source exits `1` and keeps its old state
- [ ] Typecheck, lint and the relevant tests pass
- [ ] PIPELINE CLI table, `.claude/MAP.md` and `.claude/CLAUDE.md` commands updated
