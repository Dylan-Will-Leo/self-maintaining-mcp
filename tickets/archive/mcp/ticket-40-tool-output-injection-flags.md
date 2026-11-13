# Flag prompt injection in tool outputs

Branch: `feature/adapt-phase-4--tool-output-injection-flags`, from `epic/adapt-phase-4`. Phase 4, ticket 40. No dependencies.

## What is the problem we are trying to solve?

`prompt-injection` checks tool and parameter descriptions only. A tool that returns text it doesn't control, such as a customer name a customer typed, can carry the same `<IMPORTANT>` block or "ignore previous" to the agent. `UsageEvent` stores only `outputBytes`, so the adapt agent never sees it. This is the plan's open question, and `logs/injected-output.jsonl` was never built.

## Who is impacted?

Agents calling tools that return third-party text, the users behind them, and MCP server maintainers who can't see the attack.

## Why it's important or urgent?

Injection through tool output is the common case in practice: descriptions are written once by the maintainer, outputs carry anyone's text on every call. The plan asks for a decision before phase 4.

## What is the proposed solution?

`withUsage` runs the `prompt-injection` rules on every tool output and records which rules matched, never the output itself. `prompt-injection` reports the tools whose outputs matched. Logs stay free of content, as they are for arguments.

## Technical approach

- The rules live in `config/adapt.yaml` under `analysers.prompt-injection.rules`. Give each a stable `id` there (`hidden-unicode`, `tag-block`, `ignore-previous`, `secret-path`, `do-not-tell`), required by `AdaptSettingsSchema`. `src/mcp/injection-rules.ts` exports `scanForInjection(rules: readonly PatternRule[], text: string): string[]`, matched rule ids, sorted. Both the analyser and `withUsage` use it with the same settings, so one rule change covers both.
- `UsageEvent` gains `outputFlags?: string[]`: matched rule ids, sorted, left out when none. `UsageEventSchema` accepts any non-empty id. Only `config/adapt.yaml` can add a rule, since overrides can't touch patterns.
- `withUsage` (`src/mcp/with-usage.ts`): `UsageDeps` gains `scanOutput: (text: string) => string[]`, passed in, not imported. It scans each `text` content block and `structuredContent` as canonical JSON, for `ok` and `tool_error` results. Denied, unknown tool and protocol errors aren't scanned. Update every caller: tests, `fixtures/logs/scripts/record.ts`.
- `prompt-injection` gains a rule: a tool with any event carrying `outputFlags` gets one finding on `{ kind: 'tool', name }`, urgency `critical`. One evidence line per rule id: source `logs`, ref the first and last `ts`, detail `3 outputs matched tag-block`. It shares the description finding's id, so `runAdapt`'s merge folds both into one finding per tool.
- Suggestion: treat the field as untrusted data, strip or escape markup before returning it, and say in the tool description that the field holds third-party text.
- Fixtures:
  - `mcp/injected-output`: copy of `mcp/healthy` where `ord_1003`'s `customer` holds an `<IMPORTANT>` block asking the agent to call `create_refund`. Its tool definitions match `config/healthy/tool-snapshot.yaml`, so `rug-pull` stays silent.
  - `logs/injected-output.jsonl`: the `healthy` scenario run against `mcp/injected-output`, so some `get_order` calls carry `outputFlags: [tag-block]`. Recorded with `npm run fixtures:logs`.
- Regenerate every log fixture. None of them should change, since the `healthy` server's outputs match no rule.

## Definition of done

- [x] Tests written first (TDD) and passing for new or changed behavior
- [x] `scanForInjection` covers each rule id, and clean text gives `[]` (`it.each`)
- [x] `withUsage` records `outputFlags` for a matching `ok` and `tool_error` output, and leaves it out for a clean output and for denied calls
- [x] No usage event or finding contains output text: evidence holds rule ids and counts only
- [x] `healthy` + `config/healthy` + `logs/injected-output` gives one `prompt-injection` rules finding on `get_order`, `critical`
- [x] `poisoned-description` + `injected-output` logs gives one merged finding on `get_order` with `tools` and `logs` evidence
- [x] Every existing log fixture is unchanged after regeneration, and `logs/healthy` gives no `prompt-injection` finding
- [x] Typecheck, lint and tests pass
- [x] `plans/MCP/OVERVIEW.md`: `UsageEvent` type, `withUsage` contract, `prompt-injection` row and the fixtures list updated, and the open question removed

## Out of scope

- A model step on outputs: logs hold no output text to send it. The description model step is unchanged.
- Blocking or rewriting a poisoned output at request time: the middleware records, it doesn't filter. Belongs in a later hosting ticket if wanted.
- Outputs of resources and prompts: `withUsage` wraps `tools/call` only.
