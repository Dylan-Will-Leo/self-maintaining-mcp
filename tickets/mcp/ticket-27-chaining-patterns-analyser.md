# `chaining-patterns` analyser

Branch: `feature/adapt-phase-3--chaining-patterns-analyser`, from `epic/adapt-phase-3`. Phase 3, ticket 27 of 32. Depends on [model in `runAdapt`](ticket-23-model-in-run-adapt.md).

## What is the problem we are trying to solve?

When most sessions call `list_orders` → `get_order` → `create_refund`, the agent does a refund task in three round trips. Each one costs latency and context, and each is a chance to fail. One task-shaped tool would do it in one.

## Who is impacted?

Agents doing multi-step tasks, and the users waiting for them.

## What is the proposed solution?

Flag tool chains that recur across sessions, and suggest one tool to replace each.

## Technical approach

- `src/mcp/analysers/chaining-patterns.ts` exports `createChainingPatternsAnalyser(thresholds?)`. Category `optimisation`.
- Rules over `signals.sessions`:
  - A chain is three consecutive calls to three distinct tools. Two-tool chains are noise: `list_orders` → `get_order` is in 53% of `logs/healthy` sessions.
  - A session counts a chain once.
  - A candidate is in at least `chainRate` of sessions, default `0.3`, and at least `minSessions`, default `10`.
  - Of chains over the same three tools, keep only the most common. `get_order` → `create_refund` → `list_orders` is a rotation of the same chain.
- Measured: the top chain is in 10% of sessions in `logs/healthy` and 70% in `logs/chained-calls`.
- The model gets each chain with its tools' definitions. It returns `{ chains: { tools: string[], name: string, description: string }[] }`. `tools` must equal a candidate, and `name` must be snake_case.
- One finding per chain:

  | Field | Value |
  |---|---|
  | `target` | `{ kind: 'server', name: 'list_orders → get_order → create_refund' }` |
  | `urgency` | `medium` |
  | `confidence` | `0.7` |
  | `evidence` | `logs`, ref the chain: `28 of 40 sessions (70%, threshold 30%)` |
  | `suggestion` | Add `<name>`: `<description>`, and keep the chained tools for other uses |

- Fixtures: `chaining-patterns-valid.json` suggests `refund_order`. `chaining-patterns-malformed.json` returns a chain that wasn't a candidate.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `logs/chained-calls` gives exactly one finding, for `list_orders → get_order → create_refund`
- [ ] Every other `logs/` fixture gives no candidates and makes no model call
- [ ] A rotation of a chain doesn't give a second finding
- [ ] Custom thresholds are respected (`it.each`)
- [ ] Typecheck, lint and tests pass
- [ ] `chaining-patterns` row in `plans/MCP/OVERVIEW.md` names the chain rule
