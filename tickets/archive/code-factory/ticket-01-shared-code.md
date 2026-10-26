# Shared code and model roles

Branch: `feature/code-factory--shared-code`, from `epic/code-factory`. Ticket 1 of 17. Create `epic/code-factory` from `main` first. Same work as `API` step 1: whichever area starts first does it.

## What is the problem we are trying to solve?

The code factory needs findings, the dead letter queue and the model factory, but they live in `src/mcp/`, and `CLAUDE.md` only lets one area import another through its public entry point. The model factory also has one role, `analyser`, with a 1,000-token limit, which is far too small for a coding agent.

## Who is impacted?

Everyone building `CODE-FACTORY` or `API`.

## What is the proposed solution?

Move the code every area needs into `src/shared/`, and give the model factory one role per kind of agent, each with its own limits.

## Technical approach

- Move to `src/shared/`, exported through `src/shared/index.ts`:
  - `finding.ts`: the schemas, types and `FindingMethodSchema`;
  - `finding-id.ts`, `canonical-json.ts`, `clock.ts`, `error-reason.ts`, `redact.ts`;
  - `model-step.ts`, `dead-letter.ts`;
  - `model.ts`, `agent-config.ts`.
- `src/mcp/` imports them from `src/shared/index.ts`. `src/mcp/index.ts` re-exports what it exports today, so nothing outside `src/mcp/` changes.
- `Finding.analyser` becomes `string` in `src/shared/`. `AdaptReportSchema` narrows it back to `AnalyserNameSchema`, as [API shared with MCP](../../../plans/API/OVERVIEW.md#shared-with-mcp) says.
- `AgentConfig.models` gains `orchestrator`, `coder`, `tester` and `reviewer`, beside `analyser`:
  - Each role is optional and read from `ADAPT_MODEL_<ROLE>`.
  - `createModel(config, role)` throws `InvalidAgentConfig` naming the variable when the role's model isn't set. So an adapt run needs only `ADAPT_MODEL_ANALYSER`.
- `MODEL_LIMITS` in `src/shared/model.ts` holds `maxTokens` per role: `analyser` 1,000, `orchestrator` 4,000, `coder` 16,000, `tester` 8,000, `reviewer` 8,000. Timeout and retries stay shared.

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] Every moved file's tests pass from `src/shared/`. `MCP` tests pass with only import paths changed
- [x] Nothing under `src/` imports `src/mcp/` internals except `src/mcp/` itself
- [x] `createModel` uses each role's `maxTokens`, and throws `InvalidAgentConfig` for a role whose model isn't set (`it.each` over the roles)
- [x] `loadAgentConfig` still needs only `OPENROUTER_API_KEY` and `ADAPT_MODEL_ANALYSER`
- [x] Typecheck, lint and tests pass
- [x] `plans/MCP/OVERVIEW.md`, `plans/API/OVERVIEW.md` and `plans/CODE-FACTORY/OVERVIEW.md` point at `src/shared/` for the moved types
