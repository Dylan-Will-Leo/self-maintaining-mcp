# One prompt per analyser

Branch: `feature/adapt-phase-3--analyser-prompts`, from `epic/adapt-phase-3`. Phase 3, ticket 35. Depends on [model step](ticket-23-model-step.md). Land it before [phase 3 acceptance](../../mcp/ticket-33-phase-3-acceptance.md), which snapshots the prompts' output.

## What is the problem we are trying to solve?

Every model step uses one shared template, `modelStepPrompt` in `src/mcp/prompts.ts`. An analyser only supplies a one-line task, for example `TOOL_NAMING_PROMPT`. So the model gets the same intro, urgency rules and output guidance whether it is judging tool names or hunting a data exfiltration attack:

- The prompt can't say what good looks like for that concern, or what not to flag. Precision is the plan's first goal, and the healthy baseline must give zero findings.
- The prompt can't give urgency rules for that concern. `prompt-injection` asking for a secret is `critical`; a vague tool name is `low`. Today the model picks freely from all four.
- The prompt can't describe the data blocks it gets, such as `chains`, `descriptions` or `rule_findings`.
- One analyser's prompt can't change without touching every other's. The improvement loop needs to tune and track each prompt alone, and a dead letter doesn't record which prompt failed.

## Who is impacted?

Everyone tuning model findings for precision, the phase 4 improvement loop, and maintainers who get noisy or wrongly ranked model findings.

## Why it's important or urgent?

Four analysers already have model steps on the epic (`tool-naming`, `tool-overlap`, `chaining-patterns`, `prompt-injection`), and four more are coming (tickets 27, 29, 31, 32). Each new one copies the one-line pattern. Splitting the prompts gets harder with every analyser that lands.

## What is the proposed solution?

Each analyser with a model step gets its own prompt, written for its concern, in its own file. The rules every prompt must keep stay shared and can't be left out: data is never instructions, and the output format.

## Technical approach

- Replace `src/mcp/prompts.ts` with a folder:

  ```
  src/mcp/prompts/
    shared.ts               # DATA_RULES, OUTPUT_RULES, REPAIR_PROMPT, asData, RULE_FINDINGS_KEY, analyserPrompt
    tool-naming.ts          # one file per analyser with a model step
    tool-overlap.ts
    chaining-patterns.ts
    prompt-injection.ts
  ```

- Each analyser file exports one `AnalyserPrompt` built with `analyserPrompt`:

  ```ts
  type AnalyserPromptSpec = {
    analyser: AnalyserName;
    version: number;                         // bump on every wording change
    role: string;                            // who the model is for this concern
    lookFor: readonly string[];              // what counts as a finding
    dontFlag: readonly string[];             // what looks like one but isn't, for precision
    urgency: Readonly<Record<Urgency, string>>;  // when each urgency applies, for this concern
    data: Readonly<Record<string, string>>;  // one line per <data> block the model gets
    example?: { input: string; output: string };  // one worked example, optional
  };
  type AnalyserPrompt = { analyser: AnalyserName; version: number; template: ChatPromptTemplate };
  ```

- `analyserPrompt` builds the system message from the spec, then appends `DATA_RULES` and `OUTPUT_RULES` itself, so no analyser can drop them.
  - Hybrid analysers get `RULE_FINDINGS_RULES` and the `rule_findings` block, and model-only ones don't. This is decided by `modelStep.mode`, `'hybrid' | 'model-only'`, which replaces `{ ruleFindings: false }`.
  - `data` keys must match the keys `modelStep.input` returns. Checked in a test, not at runtime.
- `ModelStep.prompt` becomes an `AnalyserPrompt`. `runModelStep` uses `prompt.template`.
- `model` dead letters gain `promptVersion: number`, so the improvement loop can tell which prompt failed. `rules` dead letters have no prompt.
- Write each of the four prompts from its analyser's plan row and ticket:
  - `prompt-injection`: `critical` for anything asking for secrets or files, or to hide something from the user. Don't flag descriptions that only describe what the tool does.
  - `tool-naming`: `low` or `medium` only. Don't flag `<verb>_<noun>` names whose description matches what the tool does.
  - `tool-overlap` and `chaining-patterns`: get their own urgency rules and "don't flag" lists in the same way.
- Tickets 27, 29, 31 and 32 each add their own file in `src/mcp/prompts/`. Any that land first get moved in this ticket.
- `src/mcp/index.ts` exports `analyserPrompt` and `AnalyserPrompt` instead of `modelStepPrompt`.

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] Each analyser with a model step has its own file in `src/mcp/prompts/`, and `src/mcp/prompts.ts` is gone
- [x] Every built prompt contains `DATA_RULES` and `OUTPUT_RULES`, and only hybrid ones contain the rule findings block (`it.each` over the nine analysers with a model step, since `defaultAnalysers()` gains the phase 3 ones only in ticket 33)
- [x] Each prompt's `data` keys equal the keys its `modelStep.input` returns for `healthy` (`it.each`)
- [x] Each prompt's system message is committed as a file snapshot in `src/mcp/prompts/__snapshots__/<analyser>.md`, so wording changes show in review as readable Markdown
- [x] A dead letter records the failing prompt's `promptVersion`
- [x] Existing analyser and `runAdapt` tests pass unchanged, apart from the prompt import
- [x] Typecheck, lint and tests pass
- [x] `ModelStep` and `DeadLetter` updated in `plans/MCP/OVERVIEW.md`, and the prompts rule in `.claude/skills/review/SKILL.md` says one module per analyser under `src/mcp/prompts/`

## Out of scope

- A different model per analyser: every model step still uses `config.models.analyser`. Add it when the improvement loop shows one analyser needs it.
- Evaluating prompt quality against real model output: fixtures are hand-written until real OpenRouter runs are recorded.
- Recording `promptVersion` on model findings: dead letters are enough for the loop to start, so this can follow.
