# Answer model calls with local Claude Code

Branch: `feature/pipeline-phase-0--claude-code-model`, from `epic/pipeline-phase-0`. Phase 0, ticket 9. Independent of ticket 07. The [demo](../../pipeline/ticket-08-demo.md) depends on it.

## What is the problem we are trying to solve?

Every model call goes through OpenRouter, and we have no OpenRouter key yet. Without one, `adapt` only runs with `--rules-only`, `factory` exits naming `OPENROUTER_API_KEY`, and `learn` can't run at all. The demo's rehearsal with real models (ticket 08) is blocked, and no agent prompt has ever met a real model.

## Who is impacted?

- Us, running the demo and the first real-model rehearsal.
- Anyone trying the CLI who has Claude Code but no OpenRouter account.

## What is the proposed solution?

A second model provider. With `ADAPT_MODEL_PROVIDER=claude-code`, each model call runs one headless `claude -p` session on this machine, on the user's Claude plan, and needs no API key. Agents, prompts and output validation don't change: only what answers the call does. OpenRouter stays the default.

| | `openrouter` (default) | `claude-code` |
|---|---|---|
| Needs | `OPENROUTER_API_KEY`, `ADAPT_MODEL_ANALYSER` | the `claude` CLI, logged in |
| Model ids | OpenRouter ids, such as `anthropic/claude-sonnet-5.5` | Claude Code aliases or ids, such as `sonnet`, `haiku`, `claude-opus-5-5`. Every role defaults to `sonnet` |
| Speed | one HTTP request | a CLI start and a request, about 2 to 10 seconds |
| Cost | OpenRouter prices from `ADAPT_MODEL_PRICES` | the Claude plan. `ADAPT_MODEL_PRICES` is optional: a missing price counts as `0` |
| Embeddings | `ADAPT_MODEL_EMBEDDING` | none, so no work history: traces go to `traces.jsonl` |

## Technical approach

- `src/shared/agent-config.ts`: `AgentConfig` gains `provider: 'openrouter' | 'claude-code'` from `ADAPT_MODEL_PROVIDER`, default `openrouter`. With `claude-code`, `OPENROUTER_API_KEY` isn't read, every model role defaults to `sonnet`, `ADAPT_MODEL_EMBEDDING` is rejected naming the provider, and `modelPrice` returns `{ input: 0, output: 0 }` for a model with no price.
- `src/shared/claude-code-model.ts`: `ClaudeCodeChatModel extends BaseChatModel`, built with `{ model, timeoutMs, maxRetries, run }`. `run` is injected, so tests never start `claude`.
  - `bindTools([tool])` keeps the one tool's name and JSON schema. Every call in the codebase is `withStructuredOutput(schema, { method: 'functionCalling' })`, which binds exactly one tool.
  - `_generate(messages)`: system messages become `--system-prompt`, the rest go on stdin as text. The args are `-p --output-format json --no-session-persistence --model <model> --json-schema <tool schema> --tools "" --strict-mcp-config --setting-sources ""`.
  - Parses the CLI's JSON envelope with zod. `structured_output` becomes one tool call with the bound tool's name. `usage.input_tokens` plus the cache tokens, and `usage.output_tokens`, become `usage_metadata`, so `RunCost` counts them. `is_error`, a non-zero exit or a missing `structured_output` throws, and the model step dead-letters it as with any model failure.
  - The child runs in a new empty temp folder, removed afterwards, so no repo's `CLAUDE.md` or settings load. Its environment is `PATH`, `HOME` and `USER` only: `USER` because on macOS it names the Keychain entry holding the login. No model keys and no `GITHUB_TOKEN`. With `--tools ""` it can't read files, run commands or fetch.
  - `timeoutMs` kills the child. `maxRetries` retries a failed call. The CLI has no `maxTokens` flag, so that setting is ignored.
- `src/shared/model.ts`: `createModel` returns a `ClaudeCodeChatModel` when `config.provider` is `claude-code`, with the real `run`, `createClaudeRun`, which spawns `claude` and writes the prompt to stdin. It stays the one place that builds a model.
- Fixture: `fixtures/llm/claude-code/envelope.json`, a recorded `claude -p --output-format json` result with fake ids.
- Docs: the "all models go through OpenRouter" rule in `.claude/CLAUDE.md`, the `review` skill and `plans/OVERVIEW.md` gains the exception: OpenRouter, or local Claude Code when `ADAPT_MODEL_PROVIDER=claude-code`, both built by `createModel`. The PIPELINE plan lists `ADAPT_MODEL_PROVIDER`.
- Risks:
  - A code factory run makes dozens of calls, each a CLI start with about 4,000 tokens of overhead. It counts against the plan's usage limits.
  - `RunCost` reads `0` without prices, so `maxCostUsd` won't stop a run. `maxWorkItems` and `maxReviewRounds` still bound it.
  - The CLI's JSON envelope isn't a versioned API. The zod parse fails loudly if it changes.
  - A failed call is retried up to `maxRetries` (2 for the analyser), so one failure can cost three calls.

## Out of scope

- Embeddings and work history through Claude Code. There is no embeddings endpoint.
- Streaming, and calls without a bound tool. Nothing in the codebase makes one.
- Recording real responses as LLM fixtures. Ticket 08's rehearsal does that.

## Definition of done

- [x] Tests written first (TDD) and passing, with a fake `run` and the recorded envelope: never a real `claude` process in tests
- [x] `loadAgentConfig` with `ADAPT_MODEL_PROVIDER=claude-code` and no other variable gives `sonnet` for every role; unset or `openrouter` behaves exactly as before
- [x] A structured call returns the envelope's `structured_output` as a tool call that `withStructuredOutput` parses, and its token usage reaches `usage_metadata`
- [x] The child gets the isolation args, an empty temp `cwd`, and an environment of `PATH`, `HOME` and `USER` only
- [x] `is_error`, a non-zero exit, a missing `structured_output` and a timeout each throw; a model step on such a call dead-letters it
- [x] `adapt` on `fixtures/servers/loose-schema` with the provider and a fake `run` yields the same findings as with the fake model
- [x] Typecheck, lint and the relevant tests pass
- [x] `.claude/CLAUDE.md`, the `review` skill, `plans/OVERVIEW.md` and the PIPELINE plan updated
- [x] Smoke run by hand, noted in the PR: `ADAPT_MODEL_PROVIDER=claude-code ADAPT_MODEL_ANALYSER=haiku adapt` on a copy of the `orders` folder writes a report with no dead letters
