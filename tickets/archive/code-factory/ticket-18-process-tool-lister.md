# Process tool lister: list a real server's tools over stdio

Branch: `feature/code-factory-phase-3--process-tool-lister`, from `epic/code-factory-phase-3`. Phase 3, ticket 18, first. PIPELINE tickets 03, 04 and 05 depend on it.

## What is the problem we are trying to solve?

The rerun after each work item lists the worktree's tools through a `ToolLister`, and the only one is `fixtureToolLister` in `test/fixtures.ts`. It imports `src/server.ts` and expects a `createServer` export, which only our fixtures have. A real MCP server has its own entry point, so the code factory can't rerun an analyser on a real repo, and the `adapt` and `spec` commands can't list tools.

## Who is impacted?

- The code factory on any real repo.
- PIPELINE's `adapt`, `spec` and `factory` commands.

## What is the proposed solution?

A `ToolLister` that starts the server's own stdio command in the repo or worktree, calls `tools/list` through the MCP SDK client, and stops the process. The command comes from `pipeline.yaml` `tools.command`.

## Technical approach

- `src/code-factory/process-tool-lister.ts`, exported from `index.ts`: `createProcessToolLister({ command, timeoutMs, spawnTransport })`.
  - `spawnTransport` defaults to the SDK's `StdioClientTransport` with `cwd` set to the worktree, so tests can inject one.
  - The child gets a minimal environment: `PATH` and `NODE_ENV=test`. Never this process's model keys or `GITHUB_TOKEN`, since the worktree holds agent-written code.
  - Paginate `tools/list` with `nextCursor` until done.
  - `timeoutMs` (default 30,000) kills the process. Failure throws `ToolListFailed` with the command, exit code and the last 2,000 characters of stderr, redacted with the `secret-exposure` rules.
  - The process is killed in a `finally`, on success and failure.
- Fixture: `fixtures/mcp/stdio.ts` starts any `mcp/` fixture's `createServer` over stdio, picked by an argument. It is a fixture server, so tests may spawn it.
- `fixtureToolLister` stays for fast in-process tests.

## Definition of done

- [x] Tests written first (TDD) and passing: lists `mcp/healthy`'s tools through `fixtures/mcp/stdio.ts`, equal to `expected-tools.json`
- [x] A command that exits early, writes no MCP, or hangs past the timeout throws `ToolListFailed`, and no child process is left running
- [x] The child's environment holds no variable beyond the allow-list
- [x] Typecheck, lint and the relevant tests pass
- [x] Code factory plan updated: `ToolLister` implementations
