# Central analyser settings file

Branch: `feature/central-analyser-settings`, from `main` after `epic/adapt-phase-3` merges. Ticket 36. Every analyser file changes, so starting it while phase 3 analysers are in flight means conflicts in each one.

## What is the problem we are trying to solve?

Every tunable rule is hard-coded where it is used, across about 20 files:

| Kind | Examples | Where |
|---|---|---|
| Thresholds | `minCalls = 50`, `share = 0.75`, `p95Ms = 2000`, `maxKeyAgeDays = 365`, `chainRate = 0.4` | Default parameters of each `create<Name>Analyser` |
| Fixed cut-offs | `HIGH_FAILURE_RATE = 0.5`, `HIGH_TOOL_ERROR_RATE = 0.5`, `CONFIDENT_WINDOW_DAYS = 28`, `MIN_MODEL_SESSIONS = 2` | Module constants |
| Word and pattern lists | `READ_VERBS`, `KEY_SHAPES`, `SECRET_NAME`, `prompt-injection` `RULES`, `ALL_INTERFACES` | Module constants |
| Urgency and confidence | `urgency: 'critical'`, `confidence: 0.9`, in every finding | Inline, per analyser |
| Model and report limits | `MODEL_CONFIDENCE = 0.7`, `TIMEOUT_MS`, `MAX_TOKENS`, `MAX_OUTPUT_LENGTH = 4_000`, `MAX_SPAN = 80` | `model.ts`, `model-step.ts`, `dead-letter.ts`, `prompt-injection.ts` |

Changing one means finding it in the code, and nobody can see all the current values in one place. The improvement loop must also tune values per server, which can't happen while they live in source.

## Who is impacted?

Whoever tunes the adapt agent for precision, the improvement loop (phase 5), and MCP server maintainers who want different thresholds for their server.

## What is the proposed solution?

One YAML file holds every tunable value of every analyser, with the current values as defaults. A server can override any of them in its own file next to `server.yaml`. Code reads the merged, validated settings and holds no tunable values of its own.

## Technical approach

- `config/adapt.yaml` at the repo root holds the defaults. YAML matches `server.yaml`, `permissions.yaml` and `tool-snapshot.yaml`. `.env` stays for secrets only (`OPENROUTER_API_KEY`).
- One section per analyser, plus `model` and `report`:

  ```yaml
  analysers:
    overused-tools:
      minCalls: 50
      share: 0.75
      repeatRate: 0.2
      urgency: medium
      confidence: 0.8
    tool-performance:
      minCalls: 20
      p95Ms: 2000
      failureRate: 0.05
      highFailureRate: 0.5        # above this, urgency is high
    tool-schema:
      readVerbs: [get_, list_, search_, find_, fetch_]
    secret-exposure:
      minSecretLength: 16
      keyShapes:
        - { prefix: sk_live_, label: an sk_live_ key }
  model:
    timeoutMs: 30000
    maxRetries: 2
    maxTokens: 1000
    temperature: 0
    findingConfidence: 0.7
  report:
    deadLetterOutputChars: 4000
    quotedSpanChars: 80
  ```

- `src/mcp/adapt-settings.ts`:
  - `AdaptSettingsSchema`: zod, strict, one schema per analyser section. It rejects unknown keys, out-of-range values (rates in 0 to 1, positive counts) and patterns that don't compile.
  - `parseAdaptSettings(defaults: string, override?: string): AdaptSettings` parses both YAML texts and deep-merges the override onto the defaults. Lists replace, they don't append, except security pattern lists (below).
  - Only an entry point reads the files, as with `loadAgentConfig`.
- **The adapt agent audits the server, so the server can't weaken the audit.** A hostile or careless override could otherwise silence a check without it showing as skipped (`minSecretLength: 10000`), push critical findings down (`urgency: low`), or get text into the report that PIPELINE's model reads (an instruction in a key shape label, or `quotedSpanChars: 100000` so a whole injected description is quoted). So:
  - **Security sections only get stricter.** `SECURITY_SETTINGS` names the security analysers. In their sections an override may only lower the thresholds marked `only lowers`, raise urgencies and confidences, and add to `allInterfaces`, `secretNames` and `keyShapes`. Anything else is rejected with the key path, including `enabled: false` and any key missing from the strictness table, so a new key fails closed.
  - **No regexes in overrides.** `prompt-injection` `rules` and `input-injection` `sinks` can only change in `config/adapt.yaml`, so no unreviewed pattern, or the catastrophic backtracking it can cause, reaches a run.
  - **`model` and `report` can't be overridden.**
  - **Bounded values.** Labels are at most 40 plain characters, key prefixes and secret names are plain tokens, patterns are at most 500 characters, `quotedSpanChars` is at most 200, `deadLetterOutputChars` at most 20,000, and the model limits have maximums.
  - **Every override is reported.** `parseAdaptSettings` returns `overrides: { key, defaultValue, value }[]`, `runAdapt` copies it to `AdaptReport.overrides`, and `renderReport` lists it first under `## Settings overrides`.
  - **Ownership.** `config/adapt.yaml` and server overrides belong to whoever runs the adapt agent and live outside the server's repo. The code factory and models never write them, and the improvement loop only proposes overrides as a PR.
- An optimisation analyser's values can all be overridden, and its lists replace the defaults. A server that wants one off uses `enabled: false`, which lands it in `skipped` with the reason `disabled in adapt.yaml`, so a switched-off analyser stays visible in every report.
- Factories take their section, with no defaults of their own: `createOverusedToolsAnalyser(settings.analysers['overused-tools'])`. `defaultAnalysers(settings)` builds them all. `createModel` and `createDeadLetter` take their limits from `settings.model` and `settings.report`.
- Stays in code, because it isn't tunable: `DAY_MS`, the chain `SEPARATOR`, `COMPARED_FIELDS`, JSON Schema `TYPE_KEYWORDS`, and the OpenRouter base URL, which the review skill requires in the model factory.
- Tests load `config/adapt.yaml` once through `loadAdaptSettingsFixture()` in `test/fixtures.ts`. Tests that check a threshold pass a modified copy of that section.
- Before removing a constant, check its value matches the ticket and plan. Copy the code value into `adapt.yaml`, and fix the plan or ticket where they disagree.

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] `config/adapt.yaml` holds every value in the table above, and no analyser, `model.ts`, `model-step.ts` or `dead-letter.ts` keeps a default threshold, cut-off, list, urgency or confidence of its own
- [x] Every existing test passes against `config/adapt.yaml` with no expected value changed, showing the defaults are the current behaviour
- [x] An override file changes one threshold and leaves the rest at their defaults
- [x] Invalid settings are rejected with the key path: an unknown key, a rate over 1, a pattern that doesn't compile (`it.each`)
- [x] An override can add a `keyShapes` entry but not remove a built-in one
- [x] `enabled: false` puts the analyser in `skipped` with the reason `disabled in adapt.yaml`, and runs nothing
- [x] An override that loosens a security analyser is rejected with the key path: a raised threshold, a lowered urgency or confidence, `enabled: false`, a pattern in `rules` or `sinks` (`it.each`)
- [x] An override of `model` or `report` is rejected
- [x] A label carrying markup, a key prefix with spaces and an over-limit quote or dead letter length are rejected (`it.each`)
- [x] Every overridden value is in `AdaptReport.overrides` and rendered first under `## Settings overrides`, and a report without overrides has no such section
- [x] A test checks `SECURITY_SETTINGS` lists every security analyser
- [x] Typecheck, lint and tests pass
- [x] `AdaptSettings` and `SettingsOverride` added to `## Types` and the design section of `plans/MCP/OVERVIEW.md`, with the ownership rule, and the plan rows' numbers point at `config/adapt.yaml` instead of repeating them
- [x] The review skill gets a rule: tunable values live in `config/adapt.yaml`, not in analyser code

## Out of scope

- Writing overrides automatically: the improvement loop does that in phase 5.
- Hot reload while a server runs: the adapt agent runs on a schedule and reads settings once per run.
- Prompt text: ticket 35, one prompt per analyser, on `epic/adapt-phase-3`, moves prompts into their own files, and they stay code.
