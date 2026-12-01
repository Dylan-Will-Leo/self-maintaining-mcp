# Report each run's model cost

Branch: `feature/code-factory-phase-3--run-cost`, from `epic/code-factory-phase-3`. Phase 3, ticket 20. Independent of tickets 18 and 19.

## What is the problem we are trying to solve?

`createRunBudget` counts every model call's cost to enforce `maxCostUsd`, then throws the number away. A maintainer can't see what a run cost, which agent spent it, or whether the budget is set well. The goal "fewer review rounds" can't be weighed against what it costs.

## Who is impacted?

Whoever pays for OpenRouter and sets the run budget.

## What is the proposed solution?

Every `CodeFactoryRun` carries a `cost` block, totalled and per agent and per work item, and the PR body ends with one cost line.

## Technical approach

- `RunSpend` in `src/code-factory/budget.ts` keeps its calls: agent, work item, input and output tokens, US$. It exposes `summary()`.
- `CodeFactoryRun.cost`: `{ totalUsd; inputTokens; outputTokens; byAgent: Record<MemoryAgent, number>; byWorkItem: Record<string, number> }`, rounded to cents only when rendered.
- `renderPullRequest` adds `Model cost: US$<total> of US$<budget>`, with the per-agent split.
- Each work item trace gains `costUsd`, so the learning loop's measure step can compare cost across lesson versions later.
- Same shape as MCP's [cost reporting ticket](../../mcp/ticket-45-cost-reporting.md), so PIPELINE can sum both. Define `RunCost` once in `src/shared/`.

## Definition of done

- [x] Tests written first (TDD): a run with fake models reporting known token usage gives the exact `cost` block
- [x] A run with no work items has a zero cost and no cost line
- [x] The PR body shows the cost line, covered by the `renderPullRequest` tests
- [x] Typecheck, lint and the relevant tests pass
- [x] Code factory `## Types` updated with `cost` and `Trace.costUsd`
