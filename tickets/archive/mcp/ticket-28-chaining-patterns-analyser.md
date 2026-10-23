# `chaining-patterns` analyser

Branch: `feature/adapt-phase-3--chaining-patterns-analyser`, from `epic/adapt-phase-3`. Phase 3, ticket 28 of 33. Depends on [model step](ticket-23-model-step.md).

## What is the problem we are trying to solve?

When most sessions call `list_orders` → `get_order` → `create_refund`, the agent does a refund task in three round trips. Each one costs latency and context, and each is a chance to fail. One task-shaped tool would do it in one.

## Who is impacted?

Agents doing multi-step tasks, and the users waiting for them.

## What is the proposed solution?

Flag tool chains that recur across sessions, and suggest one tool to replace each.

## Technical approach

- `src/mcp/analysers/chaining-patterns.ts` exports `createChainingPatternsAnalyser(thresholds?)`. Category `optimisation`.
- Rules over `signals.sessions`, one finding per chain:
  - A chain is three consecutive calls to three distinct tools. Two-tool chains are noise: `list_orders` → `get_order` is in 53% of `logs/healthy` sessions.
  - A session counts a chain once.
  - A chain is flagged when it is in at least `chainRate` of sessions, default `0.4`, and at least `minSessions`, default `10`.
  - Of chains over the same three tools, keep only the most common, and on a tie the one that starts earlier in its sessions. `get_order` → `create_refund` → `list_orders` is a rotation of the same chain.
  - Target `{ kind: 'server', name: 'list_orders → get_order → create_refund' }`, `urgency` `medium`, `confidence` `0.8`.
  - Evidence `logs`, ref the chain: `28 of 40 sessions (70%, threshold 40%)`.
  - Suggestion: one task-shaped tool that replaces the chain, keeping the chained tools for other uses.
- Measured: the top chain is in at most 15% of sessions in every other `logs/` fixture, and 70% in `logs/chained-calls`. `logs/chained-calls` also has `create_refund` → `list_orders` → `delete_order` in exactly 30%, from the delete its script appends, so `0.4` leaves a margin both ways.
- Model step:
  - Gets the top chains per session, with their tools' definitions and the rule findings.
  - Names and describes the task-shaped tool, and flags chains the rules miss, such as a chain with a repeated tool.
  - `targets()` is the chains seen in at least 2 sessions.
- Fixtures:
  - `chaining-patterns-valid.json` suggests `refund_order` for the chain.
  - `chaining-patterns-malformed.json` names a chain no session has.

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] `logs/chained-calls` gives a rule finding and a model finding for `list_orders → get_order → create_refund`
- [x] Every other `logs/` fixture gives no rule findings, and with an empty model response no findings at all
- [x] A rotation of a chain doesn't give a second rule finding
- [x] Custom thresholds are respected (`it.each`)
- [x] Typecheck, lint and tests pass
- [x] `chaining-patterns` row in `plans/MCP/OVERVIEW.md` names the chain rule
