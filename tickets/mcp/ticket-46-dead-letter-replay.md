# Replay a dead letter: `replay` command

Branch: `feature/adapt-phase-5--dead-letter-replay`, from `epic/adapt-phase-5`. Phase 5, ticket 46. Depends on PIPELINE [ticket 03](../archive/pipeline/ticket-03-adapt-command.md), the `adapt` command.

## What is the problem we are trying to solve?

A failed rules or model step is kept as a dead letter "so it can be inspected and rerun", but nothing reruns one. After a model outage or a prompt fix, the only way to recover the missing findings is a full adapt run with every model call again.

## Who is impacted?

Whoever runs the adapt agent and wants a complete report without paying for a full rerun.

## What is the proposed solution?

Decision: a CLI command, not part of the improvement loop. `self-maintaining-mcp replay --server <dir> --dead-letter <id>` reruns the one failed analyser step over the same window and writes a new report with the recovered findings merged in.

## Technical approach

- `DeadLetter` already holds the server, analyser, method and the report's `generatedAt`. Add `window` so the replay can rebuild the context from the usage log.
- `src/pipeline/commands/replay.ts`: load the server folder and the dead letter from `dead-letters.jsonl`, rebuild the `AdaptContext` for its window, and run only that analyser through a new `runAnalyserStep(ctx, analyser, method, deps)` exported from `src/mcp/index.ts`, which `runAdapt` also uses.
- Merge: read the original report, drop the dead letter, add the new findings with `mergeFindings`, write `reports/<date>-adapt-replayed.{json,md}`. A replay that fails again writes a new dead letter and exits `1`.
- Replay uses today's settings and prompt versions, and the new dead letter or findings record them, so a replay after a prompt fix is visible.

## Definition of done

- [ ] Tests written first (TDD) with the fake model: a malformed-then-valid fake turns a `model` dead letter into findings in the replayed report
- [ ] A rules dead letter replays without a model
- [ ] An unknown id exits `1`; a replay that fails again writes a new dead letter
- [ ] Typecheck, lint and the relevant tests pass
- [ ] MCP phase 5 list and PIPELINE CLI table updated
