# `usage-anomaly` analyser

Branch: `feature/adapt-phase-3--usage-anomaly-analyser`, from `epic/adapt-phase-3`. Phase 3, ticket 30 of 32. Depends on [model in `runAdapt`](ticket-23-model-in-run-adapt.md).

## What is the problem we are trying to solve?

A leaked key or a runaway agent shows up as one user calling far more than usual. In `logs/usage-spike`, `support-bot` makes 252 calls in one hour against a median of 5. Rate limits cap the damage per minute, but nobody is told.

## Who is impacted?

Maintainers responsible for the server's data, and the owner of the key that may have leaked.

## What is the proposed solution?

Flag hours where a user calls far more than their usual rate, and say what to check.

## Technical approach

- `src/mcp/analysers/usage-anomaly.ts` exports `createUsageAnomalyAnalyser(thresholds?)`. Category `security`.
- Rules, per user over UTC hours with at least one call:
  - The baseline is the user's median calls per hour.
  - A spike is an hour with at least `spikeFactor` times the baseline, default `10`, and at least `minSpikeCalls`, default `50`.
- Measured: every log fixture other than `usage-spike` peaks at about twice its median.
- The model gets each spike with the tools called and their counts. It returns `{ spikes: { userId, hour, title, suggestion }[] }`. It words the finding and can't drop it. `userId` and `hour` must match a candidate.
- One finding per user, with an evidence line per spike hour:

  | Field | Value |
  |---|---|
  | `target` | `{ kind: 'grant', name: userId }` |
  | `urgency` | `high` |
  | `confidence` | `0.8` |
  | `evidence` | `logs`, ref `<userId> 2026-09-20T14`: `252 calls in the hour, 50x the median of 5` |
  | `suggestion` | The model's suggestion, for example rotate the key, or lower the rate limit for this user |

- Fixtures: `usage-anomaly-valid.json` words the `support-bot` spike. `usage-anomaly-malformed.json` names an hour that wasn't a candidate.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `logs/usage-spike` gives exactly one finding, for `support-bot`
- [ ] Every other `logs/` fixture gives no candidates and makes no model call
- [ ] Custom thresholds are respected (`it.each`)
- [ ] Typecheck, lint and tests pass
- [ ] `usage-anomaly` row in `plans/MCP/OVERVIEW.md` says phase 3 covers spikes only

## Out of scope

- Scraping patterns and a user's first call to a tool: no fixture shows either yet.
