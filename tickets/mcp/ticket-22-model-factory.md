# Model factory and agent config

Branch: `feature/adapt-phase-3--model-factory`, from `epic/adapt-phase-3`. Phase 3, ticket 22 of 32. Create `epic/adapt-phase-3` from `main` first.

## What is the problem we are trying to solve?

Phase 3 analysers call a model, but the project has no LangChain dependency, no place that builds a model and no config holding the OpenRouter key or model IDs.

## Who is impacted?

Everyone building a phase 3 analyser, and later `PIPELINE`, which needs the same model setup.

## What is the proposed solution?

One function that builds every chat model the project uses, through OpenRouter, from one validated config.

## Technical approach

- Add `@langchain/core` and `@langchain/openai`, pinned. Check both licences.
- `src/mcp/agent-config.ts`:
  - `AgentConfigSchema`: `{ openRouterApiKey: string; models: { analyser: string } }`.
  - `loadAgentConfig(env: Record<string, string | undefined>): AgentConfig` reads `OPENROUTER_API_KEY` and `ADAPT_MODEL_ANALYSER`. It throws `InvalidAgentConfig` naming the missing variable. Only an entry point calls it, with `process.env`.
- `src/mcp/model.ts` exports `createModel(config: AgentConfig, role: keyof AgentConfig['models']): BaseChatModel`:
  - `ChatOpenAI` with `configuration: { baseURL: 'https://openrouter.ai/api/v1' }` and `apiKey: config.openRouterApiKey`.
  - `model: config.models[role]`. No model ID in code.
  - `timeout` 30 s, `maxRetries` 2, `maxTokens` 1,000, `temperature` 0, as constants in `model.ts`.
- Export `AgentConfig`, `AgentConfigSchema`, `loadAgentConfig` and `createModel` from `src/mcp/index.ts`.
- Tests build the model and read its fields. They never call it, and use the obviously fake key `sk-or-fake-0000`.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `createModel` sets the OpenRouter base URL, the key, the model ID from config, and the timeout, retry and token limits
- [ ] `loadAgentConfig` with both variables set returns the config, and with either missing throws `InvalidAgentConfig` naming it (`it.each`)
- [ ] No test makes a network call
- [ ] Typecheck, lint and tests pass
- [ ] `AgentConfig` added to `## Types` in `plans/MCP/OVERVIEW.md`, and the `runAdapt` side effects row names `createModel`

## Out of scope

- Moving `createModel` out of `MCP` for `PIPELINE`: `PIPELINE` imports it through `src/mcp/index.ts` until a second area needs it.
- Cost reporting per run: needs OpenRouter usage data, later ticket.
