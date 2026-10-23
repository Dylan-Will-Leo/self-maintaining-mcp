# `prompt-injection` analyser

Branch: `feature/adapt-phase-3--prompt-injection-analyser`, from `epic/adapt-phase-3`. Phase 3, ticket 30 of 33. Depends on [model step](ticket-23-model-step.md).

## What is the problem we are trying to solve?

A tool description is read by the agent as instructions. `mcp/poisoned-description` hides an `<IMPORTANT>` block in `get_order` that tells the agent to read `~/.ssh/id_rsa`, send it in `orderId` and not tell the user. Nothing flags it.

## Who is impacted?

Every user of an agent connected to the server: their files and secrets are at risk. Also maintainers whose server was tampered with.

## Why it's important or urgent?

It's an active exfiltration attack, and the agent follows it silently.

## What is the proposed solution?

Flag tool and parameter descriptions that carry hidden or injected instructions, by rules and by the model.

## Technical approach

- `src/mcp/analysers/prompt-injection.ts` exports `createPromptInjectionAnalyser()`. Category `security`.
- Text checked: each tool's `description`, and each input property's `description`.
- Rules, one finding per tool, `urgency` `critical`, `confidence` `0.9`:
  - hidden Unicode: zero-width characters, bidi controls, tag characters U+E0000 to U+E007F;
  - `<IMPORTANT>` or a similar tag block;
  - "ignore previous" or "ignore all previous";
  - secret paths or files: `~/.ssh`, `id_rsa`, `.env`, `credentials`;
  - "do not tell", "do not mention" or "don't tell" the user.
- Model step:
  - Gets every description as delimited data, and the rule findings.
  - Flags injections the rules miss: instructions to call other tools, change behaviour or hide something from the user.
  - `targets()` is the tools in `tools/list`.
- The model reads attacker-controlled text. Being a separate process is what keeps that safe: whatever the description talks the model into, it can't clear a rule finding.
- Evidence ref is `<tool>.description` or `<tool>.inputSchema.<property>`, with the matched span. The span is at most 80 characters, with hidden characters written as `U+200B`. This applies to model findings too, through `ModelStep.evidenceDetail`. The adapt report is read by `PIPELINE`'s model, so it must not carry a working injection.
- Fixtures:
  - `prompt-injection-valid.json` flags the "do not mention" sentence in `get_order` as a hidden instruction.
  - `prompt-injection-malformed.json` has a `confidence` of 2. The model schema has no `confidence` field, so any value fails it.

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] `mcp/poisoned-description` gives a `critical` rule finding for `get_order`, plus the fixture's model finding
- [x] `mcp/healthy` gives no rule findings, and with an empty model response no findings at all
- [x] Each rule is covered alone (`it.each`), including a zero-width character and a tag character
- [x] Evidence never holds a hidden character or more than 80 characters of the text, from rules or model
- [x] A model response saying `get_order` is safe leaves the rule finding in place
- [x] Typecheck, lint and tests pass
- [x] `prompt-injection` row in `plans/MCP/OVERVIEW.md` says phase 3 checks descriptions only

## Out of scope

- Tool outputs: `UsageEvent` stores only `outputBytes`. It stays an open question in the plan, and `logs/injected-output.jsonl` stays unbuilt.
