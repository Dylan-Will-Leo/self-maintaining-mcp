# Rehearse the demo through OpenRouter

Branch: `feature/openrouter-rehearsal`, from `main`. Was open source ticket 05; moved here when the open source phase closed, since it didn't block the release. See [`plans/PIPELINE/DEMO.md`](../../plans/PIPELINE/DEMO.md). Needs an OpenRouter key.

## What is the problem we are trying to solve?

OpenRouter is the default provider, but no real OpenRouter call has run the demo. The two rehearsals ran on `haiku` through `claude-code`, which returns structured output by a different route (`--json-schema`) than OpenRouter (`withStructuredOutput` with function calling). Most of `fixtures/llm/` is still hand-written, not recorded.

## Who is impacted?

Every user: a public user brings an OpenRouter key, not a Claude plan.

## Why it's important or urgent?

A first-run failure on the default path is what a public user would see first. This also tries the plan's real models (a `sonnet` coder, an `opus` reviewer), which may resolve work items `haiku` handed to a person.

## What is the proposed solution?

Rehearse the demo in `plans/PIPELINE/DEMO.md` with OpenRouter and the plan's models, fix what breaks, and save the responses as recorded fixtures.

## Technical approach

- Ask before the run, with the call count and an estimate: about 15 calls, under $1 at list prices with `--max-cost 1`.
- Record the responses the run makes into `fixtures/llm/`, and switch the demo end-to-end test (`test/demo.e2e.test.ts`) to them.
- Any failure becomes a test against the recorded response, as in the `claude-code` rehearsal.
- Add the run to the rehearsal table in `DEMO.md`: duration, calls, tokens, cost.

## Definition of done

- [ ] The demo runs through OpenRouter with no dead letters
- [ ] Each failure found is fixed, with a test against the recorded response
- [ ] The demo end-to-end test uses recorded OpenRouter responses
- [ ] `plans/PIPELINE/DEMO.md` has the rehearsal numbers, and drops "not rehearsed with real calls"
- [ ] Typecheck, lint and the relevant tests pass
