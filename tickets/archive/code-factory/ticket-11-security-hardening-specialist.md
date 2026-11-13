# `security-hardening` specialist

Branch: `feature/code-factory-phase-1--security-hardening-specialist`, from `epic/code-factory-phase-1`. Ticket 11 of 17. Depends on [review loop and budget](ticket-07-review-loop-and-budget.md).

## What is the problem we are trying to solve?

`input-injection`, `secret-exposure` and `prompt-injection` find code an attacker can exploit: an argument in a shell command, a hard-coded key, or instructions hidden in a tool description. Each needs a careful, specific fix.

## Who is impacted?

The machine hosting the server, the secrets it holds, and every user of an agent connected to it.

## Why it's important or urgent?

All three are `critical`.

## What is the proposed solution?

A specialist that constrains inputs, moves secrets out of source and cleans tool descriptions, without ever writing a secret anywhere.

## Technical approach

- `memory/agents/security-hardening/SKILL.md`, with skills `input-injection.md`, `secret-exposure.md` and `prompt-injection.md`:
  - **input-injection:** constrain the argument in the input schema, for example `z.string().regex(/^[\w-]+$/)`, and pass it as an argument, never inside a command string.
  - **secret-exposure:** read the value from config passed in at the entry point, delete the literal, and say in the PR that the key must be rotated. The PR never shows the old value.
  - **prompt-injection:** remove the injected text from the description. Keep the part that describes the tool.
- **The specialist reads attacker-written text.** Its prompt passes descriptions and findings as `<data>` blocks only, and its tools can't reach the network. That's the same rule as the `prompt-injection` analyser.
- Report fixtures: `injectable-tool.json`, `leaked-secret.json` (with source) and `poisoned-description.json`, each with `config/healthy` and `logs/healthy`.

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] Each fixture gives one commit, and rerunning `runAdapt` with source no longer reports its finding (`it.each`)
- [x] The `leaked-secret` commit, PR body, traces and dead letters contain no part of the fake key, checked with the `src/shared/redact.ts` rules. Traces come with [traces and PR outcomes](../../code-factory/ticket-14-traces-and-pr-outcomes.md), which checks them for the same key
- [x] The `poisoned-description` fix keeps "Get one order by its id." and removes the `<IMPORTANT>` block
- [x] A fixture response that tries a network tool or a path outside the worktree is rejected, and the work item is dead-lettered
- [x] Every file under `memory/agents/security-hardening/` parses
- [x] Typecheck, lint and tests pass
- [x] The specialists table in `plans/CODE-FACTORY/OVERVIEW.md` still matches
