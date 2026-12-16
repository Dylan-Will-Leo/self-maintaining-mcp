---
name: review
description: Review current code changes against self-maintaining-mcp conventions (TypeScript, Node, MCP, LangChain, OpenRouter). Use when the user asks for a code review.
allowed-tools: Read, Grep, Glob, Bash(git diff *), Bash(git log *), Bash(git status *)
---

# Code Review: self-maintaining-mcp Conventions

Review the current uncommitted changes (or a specific file if provided via `$ARGUMENTS`) against project conventions.

## Steps

1. **Get the diff** to understand what changed:
   ```bash
   git diff
   git diff --cached
   ```

2. **Before a ticket commit**, check that the diff holds that ticket only, nothing from another ticket, and that every item in its definition of done is met **and ticked** in the ticket file, with the ticket moved to `tickets/archive/<area>/`. Report anything missing as an error. Draft the commit message body from what a reviewer should know: deviations from the ticket, decisions, risks, follow-ups.

3. **Review each changed file** against these conventions:

### TypeScript Conventions
- `strict` mode on. Flag any change that loosens `tsconfig.json`.
- **No `any`.** Use `unknown` and narrow it. Flag `as` casts that bypass a check the compiler would otherwise do, and `!` non-null assertions without a reason.
- ESM only, named exports. No default exports, no `require`.
- **`type` for data shapes**, discriminated unions for variants (`{ kind: 'added' } | { kind: 'removed' }`) instead of class hierarchies. Exhaustive `switch` over a union ends with a `never` check.
- Data is immutable: `readonly` fields and arrays, `as const` for literal tables. Don't mutate arguments.
- **Validate at the boundary.** External input (MCP tool arguments, API responses, config files, log files) is parsed with a schema (zod) once, at the edge. Inner code takes the parsed type and doesn't re-check it.
- Return `undefined` for "not found", throw for failures. Don't return `null` and `undefined` for the same meaning.
- `async`/`await` over `.then` chains. No floating promises: every promise is awaited, returned or explicitly `void`ed.
- No unused imports or exports. Don't nitpick what the formatter/linter fixes.
- No license/copyright headers in source files. The root `LICENSE` covers the project.

### Naming
- Files: `kebab-case.ts`. Types and classes: `PascalCase`. Functions and variables: `camelCase`. Module-level constants: `UPPER_SNAKE_CASE`.
- Names match the terms used in `plans/`. Same concept, same name, everywhere (code, tool names, docs). Flag synonyms (`spec` vs `schema` vs `definition` for one thing).
- MCP tool names are `snake_case` verbs: `list_endpoints`, `diff_spec`.
- Booleans read as questions: `isStale`, `hasBreakingChange`.

### Dependencies and Side Effects
- **Dependencies are passed in**, through function parameters or a constructor, not imported singletons. This is what makes code testable with fakes.
  ```ts
  // Wrong
  import { httpClient } from './http-client.js';
  export async function fetchSpec(url: string) {
    return httpClient.get(url);
  }

  // Right
  export async function fetchSpec(client: HttpClient, url: string) {
    return client.get(url);
  }
  ```
- Configuration comes through one typed, validated config object, not scattered `process.env.X` reads.
- **Tunable values live in `config/adapt.yaml`**, not in analyser code: thresholds, cut-offs, word and pattern lists, urgencies, confidences, and model and report limits. An analyser factory takes its section of `AdaptSettings` and has no defaults of its own. Flag a new tunable constant or default parameter in `src/mcp/analysers/`, `model.ts`, `model-step.ts` or `dead-letter.ts`. A new key in a security analyser's section needs a direction in the strictness table in `src/mcp/adapt-settings.ts`, or a server override can't set it.
- Time comes from an injected clock (`now: () => Date`), never `Date.now()`/`new Date()` directly in logic. Staleness checks must be testable.
- Filesystem and network access stay at the edges. Core logic is pure: input in, result out.

### Architecture
- Business logic lives in plain modules, not in MCP tool handlers, CLI commands or HTTP routes. Those stay thin: parse input, delegate, render output.
- MCP tools declare an input schema and return structured content. Errors are returned as tool errors (`isError: true`) with a clear message, not thrown into the transport.
- **stdio MCP servers never write to stdout** except through the transport. A stray `console.log` corrupts the JSON-RPC stream. Logs go to stderr.
- Outbound HTTP goes through a dedicated client with timeouts, retries/backoff and rate-limit handling, never ad-hoc `fetch` calls inside logic.
- Area boundaries follow `plans/` (`API`, `MCP`, `PIPELINE`). Flag imports that reach into another area's internals instead of its public entry point.
- Anything that writes to a user's repo or regenerates code refuses a dirty working tree and works on a new branch. It never modifies the current branch.

### LLM (LangChain + OpenRouter)
- LangChain.js (`@langchain/core`, `@langchain/openai`, `@langchain/mcp-adapters`). Flag direct OpenAI/Anthropic SDKs or raw `fetch` calls to an LLM provider.
- **All models go through OpenRouter**, created in one model factory: `ChatOpenAI` with `configuration: { baseURL: 'https://openrouter.ai/api/v1' }` and the key from config (`OPENROUTER_API_KEY`). The one exception is `ADAPT_MODEL_PROVIDER=claude-code`, where the same factory builds a `ClaudeCodeChatModel` that runs a headless `claude -p` per call, with no tools, settings or MCP servers and only `PATH`, `HOME` and `USER` in its environment. Flag any second place that builds a model, and any change that widens what the `claude` child can do or see.
- Model IDs (`anthropic/claude-sonnet-5.5`, …) come from config, never hardcoded in logic.
- Logic takes a `BaseChatModel` (or a `Runnable`) as a parameter, like any other dependency, so tests pass a fake model.
- Structured results use `withStructuredOutput(zodSchema)`. Flag regex or `JSON.parse` on free-text model output.
- MCP tools are exposed to LangChain through `@langchain/mcp-adapters`, not hand-written tool wrappers.
- Prompts are `ChatPromptTemplate`s, one module per analyser under `src/mcp/prompts/` or `src/api/prompts/`, built with that area's `analyserPrompt` or `specAnalyserPrompt` in `prompts/shared.ts`, not strings concatenated inline. Bump a prompt's `version` on every wording change, and review its snapshot in that folder's `__snapshots__/`.
- Every model call sets `timeout`, `maxRetries` and `maxTokens`. Cost and latency are part of the contract.
- **Model output is untrusted input.** Validate it before acting on it, especially before the pipeline writes code or calls a tool.
- Don't log full prompts or responses that can contain secrets or user data.

### Test Conventions
- Vitest. Flag Jest globals or other runners in new code.
- Test naming: `describe('<unit>')` + `it('<method>_<condition>_<expectedResult>')`.
- Tests run against `fixtures/`. No real network calls, no real MCP servers outside `fixtures/`, no real OpenRouter or `claude` calls.
- New behavior has a test showing clean/unchanged input is **not** flagged.
- Tests that modify files work on a temp copy, never on `fixtures/` in place.
- See the `test` skill for the full rules (TDD flow, fixtures, helper naming, redundant test patterns, fakes vs mocks).

### Comments
The convention is that code reads without comments. Treat "default to no comments" as a floor, not a target. **Before finishing a task, re-scan the diff for comments and TSDoc and delete any that don't earn their keep.** This is a hard rule, not a soft guideline.

Flag as **errors** (delete them):
- TSDoc that only restates the function/type name. `findLatestVersion(spec)` does not need `/** Finds the latest version for the given spec. @param spec the spec @returns the latest version */`.
- Multi-line doc blocks that read like a PR description: why the module was added, what it complements, what bug it prevents. All of that belongs in the PR description. Delete it or reduce it to a one-liner.
- Comments referencing the current task, ticket, fix, PR or another file+line: `// fixes the bug in ticket-x`, `// mirrors spec-loader.ts line 102`, `// added for the pipeline flow`, `// used by X`. These belong in the PR description and rot as the code moves.
- In-test explanations of why a regression exists, or cross-references to other tests. The test name already carries the intent.
- Comments explaining a `filter`/`map`/guard clause whose intent is clear from the surrounding code.
- Trivial rephrasing of the next line, e.g. `// Create the client` above `const client = createClient(...)`.
- `@param`/`@returns` tags that add nothing beyond the parameter name and type.
- `// eslint-disable` or `// @ts-ignore` without a reason. Prefer `// @ts-expect-error <reason>`.

Keep (real non-obvious WHY):
- Comments explaining a hidden constraint, subtle invariant, or a workaround for a specific bug in a library/API (e.g. "the upstream API returns 200 with an error body on rate limit").
- Comments justifying a line that would otherwise look wrong.
- TSDoc on public contracts meant for other areas or third parties (e.g. an exported tool or plugin interface), kept short.

### General
- No `console.*` in library code. Use the project logger (stderr).
- Don't swallow errors: no empty `catch`, no `catch (e) { log(e) }` that loses the cause or hides a failure. Rethrow with `{ cause }` when wrapping.
- No `TODO` or `FIXME` left in committed code without a ticket reference (`tickets/...`).
- Security: no credentials, tokens or API keys in code, tests, fixtures or config. Fixtures that need secrets use obviously fake values.
- New dependencies: check the license and maintenance status, and that the version is pinned in `package.json`. Prefer the standard library when it's enough.

4. **Report findings** organized by severity:
   - **Errors**: Convention violations that must be fixed
   - **Warnings**: Potential issues worth discussing
   - **Suggestions**: Optional improvements

Keep the review focused and actionable. Don't nitpick style issues the formatter handles.
