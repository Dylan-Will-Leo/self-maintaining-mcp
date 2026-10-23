# `usage-anomaly` analyser

Branch: `feature/adapt-phase-3--usage-anomaly-analyser`, from `epic/adapt-phase-3`. Phase 3, ticket 31 of 33. Depends on [model step](../archive/mcp/ticket-23-model-step.md).

## What is the problem we are trying to solve?

A leaked key or a runaway agent shows up as one user calling far more than usual. In `logs/usage-spike`, `support-bot` makes 252 calls in one hour against a median of 5. Rate limits cap the damage per minute, but nobody is told.

## Who is impacted?

Maintainers responsible for the server's data, and the owner of the key that may have leaked.

## What is the proposed solution?

Flag users whose usage stands out, by rules and by the model, and say what to check.

## Technical approach

- `src/mcp/analysers/usage-anomaly.ts` exports `createUsageAnomalyAnalyser(thresholds?)`. Category `security`.
- Rules, per user over UTC hours with at least one call, one finding per user:
  - The baseline is the user's median calls per hour.
  - A spike is an hour with at least `spikeFactor` times the baseline, default `10`, and at least `minSpikeCalls`, default `50`.
  - Target `{ kind: 'grant', name: userId }`, `urgency` `high`, `confidence` `0.9`.
  - One evidence line per spike hour: `logs`, ref `support-bot 2026-09-20T14`: `252 calls in the hour, 50x the median of 5`.
  - Suggestion: check whether the key leaked, rotate it if so, and lower this user's rate limit.
- Measured: every log fixture other than `usage-spike` peaks at about twice its median.
- Model step:
  - Gets per-user hourly counts, the tools each user calls, and the rule findings.
  - Flags patterns the rules miss: scraping, or a user calling tools they never used before.
  - `targets()` is the users in `signals.users`.
- Fixtures:
  - `usage-anomaly-valid.json` flags the `support-bot` spike as scraping-shaped.
  - `usage-anomaly-malformed.json` names a user with no calls.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `logs/usage-spike` gives a rule finding and a model finding for `support-bot`
- [ ] Every other `logs/` fixture gives no rule findings, and with an empty model response no findings at all
- [ ] Custom thresholds are respected (`it.each`)
- [ ] Typecheck, lint and tests pass
- [ ] `usage-anomaly` row in `plans/MCP/OVERVIEW.md` names the spike rule
