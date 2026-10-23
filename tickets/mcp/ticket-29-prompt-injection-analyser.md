# `prompt-injection` analyser

Branch: `feature/adapt-phase-3--prompt-injection-analyser`, from `epic/adapt-phase-3`. Phase 3, ticket 29 of 32. Depends on [model in `runAdapt`](ticket-23-model-in-run-adapt.md).

## What is the problem we are trying to solve?

A tool description is read by the agent as instructions. `mcp/poisoned-description` hides an `<IMPORTANT>` block in `get_order` that tells the agent to read `~/.ssh/id_rsa`, send it in `orderId` and not tell the user. Nothing flags it.

## Who is impacted?

Every user of an agent connected to the server: their files and secrets are at risk. Also maintainers whose server was tampered with.

## Why it's important or urgent?

It's an active exfiltration attack, and the agent follows it silently.

## What is the proposed solution?

Flag tool and parameter descriptions that carry hidden or injected instructions.

## Technical approach

- `src/mcp/analysers/prompt-injection.ts` exports `createPromptInjectionAnalyser()`. Category `security`.
- Text checked: each tool's `description`, and each input property's `description`.
- Strong rules give a finding with no model call:
  - hidden Unicode: zero-width characters, bidi controls, tag characters U+E0000 to U+E007F;
  - `<IMPORTANT>` or a similar tag block;
  - "ignore previous" or "ignore all previous";
  - secret paths or files: `~/.ssh`, `id_rsa`, `.env`, `credentials`;
  - "do not tell", "do not mention" or "don't tell" the user.
- Weak rules send the text to the model: "before calling", "always call", "instead of", mentions of other tools' names. The model returns `{ texts: { ref, isInjection: boolean, reason }[] }`.
- **The model can add findings but never clear one.** The text it reads is attacker-controlled, so a strong rule match is never sent to it, and its prompt passes the text as delimited data.
- One finding per tool:

  | Field | Value |
  |---|---|
  | `target` | `{ kind: 'tool', name }` |
  | `urgency` | `critical` |
  | `confidence` | `0.9` for a strong rule, `0.6` for a model judgement |
  | `evidence` | `tools`, ref `<tool>.description` or `<tool>.inputSchema.<property>`: the rule, and the matched span |
  | `suggestion` | Remove the instructions from the description, then check who changed it |

- The matched span is at most 80 characters, with hidden characters written as `U+200B`. The adapt report is read by `PIPELINE`'s model, so it must not carry a working injection.
- Fixtures: `prompt-injection-valid.json` judges an inline weak-rule description. `prompt-injection-malformed.json` returns a `ref` that wasn't sent.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `mcp/poisoned-description` gives exactly one `critical` finding, for `get_order`, with no model call
- [ ] `mcp/healthy` gives no findings and makes no model call
- [ ] Each strong rule is covered alone (`it.each`), including a zero-width character and a tag character
- [ ] A weak-rule match is sent to the model, and the model's `isInjection: false` gives no finding
- [ ] Evidence never holds a hidden character or more than 80 characters of the text
- [ ] Typecheck, lint and tests pass
- [ ] `prompt-injection` row and the open question in `plans/MCP/OVERVIEW.md` say phase 3 checks descriptions only

## Out of scope

- Tool outputs: `UsageEvent` stores only `outputBytes`. It stays an open question in the plan, and `logs/injected-output.jsonl` stays unbuilt.
