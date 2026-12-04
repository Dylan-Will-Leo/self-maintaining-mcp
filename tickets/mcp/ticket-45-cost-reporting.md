# Report each adapt run's model cost

Branch: `feature/adapt-phase-5--cost-reporting`, from `epic/adapt-phase-5`. Phase 5, ticket 45. Shares `RunCost` and `callCostUsd` in `src/shared/run-cost.ts` with the code factory's [run cost ticket](../archive/code-factory/ticket-20-run-cost.md).

## What is the problem we are trying to solve?

Each adapt run makes up to one model call per hybrid or model-only analyser, plus repairs, and nothing records what they cost. Nobody can tell which analyser is expensive or whether a cheaper model would do.

## Who is impacted?

Whoever pays for OpenRouter and tunes `config/adapt.yaml` `model`.

## What is the proposed solution?

Decision: a `cost` block on `AdaptReport`, not a separate log. Each report carries its own cost, totalled and per analyser, and the Markdown report ends with one cost line.

## Technical approach

- `RunCost` in `src/shared/run-cost.ts` holds the totals: `{ totalUsd; inputTokens; outputTokens }`. Each area adds its own breakdown: `byAnalyser` here, as the code factory adds `byAgent` and `byWorkItem`. `callCostUsd(price, usage)` prices one call.
- `requestModelFindings` returns each call's token usage from its usage metadata. A call with no usage counts as zero and adds `usage missing` to the cost block, rather than failing: the adapt agent has no budget to enforce.
- `runAdapt` deps gain `price: ModelPrice`, from `modelPrice(config, 'analyser')`. `AdaptReport.cost` sums the calls. `--rules-only` runs report zero.
- `renderReport` adds `Model cost: US$<total>, <n> calls` after the summary.
- `AdaptReportSchema` makes `cost` optional so older report fixtures still parse; `npm run fixtures:reports` adds it.

## Definition of done

- [ ] Tests written first (TDD): fake models reporting known usage give the exact cost block, repair calls included
- [ ] A run with no model steps reports zero
- [ ] The code factory still parses every report fixture
- [ ] Typecheck, lint and the relevant tests pass
- [ ] MCP `## Types` and `runAdapt` contract updated; phase 5 list updated
