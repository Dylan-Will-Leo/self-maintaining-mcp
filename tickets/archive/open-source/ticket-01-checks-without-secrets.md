# Run checks without secrets in the environment

Branch: `feature/open-source--checks-without-secrets`, from `epic/open-source`. Open source phase, ticket 1. See [`plans/OPEN-SOURCE.md`](../../../plans/OPEN-SOURCE.md).

## What is the problem we are trying to solve?

The code factory runs `npm test`, `npm run lint` and `npm run typecheck` on code a model wrote. `run_command` in `src/code-factory/tools.ts` passes no `env`, so every check inherits the whole parent environment, including `OPENROUTER_API_KEY` and `GITHUB_TOKEN`. A test the tester wrote, or a change the specialist made, can read those keys and send them anywhere. The process tool lister already strips them; the checks don't.

## Who is impacted?

Anyone who runs `factory` with their own keys. Once the repo is public, that's every user.

## Why it's important or urgent?

Model output is untrusted input. A prompt injection in an MCP server's code, its docs or a finding can steer the model into writing a test that leaks the run's keys. This must land before the repo is public.

## What is the proposed solution?

Checks run with a short allowlist of environment variables, the same way the process tool lister starts a server. Model keys and the GitHub token never reach code the model wrote.

## Technical approach

- `createWorkspaceTools` in `src/code-factory/tools.ts` passes `env` to `run` for every check: the MCP SDK's `getDefaultEnvironment()` plus `NODE_ENV=test`, as `createProcessToolLister` does.
- Share that allowlist from one place rather than keeping two lists.
- Windows needs `SystemRoot` and friends for `npm` to start; `DEFAULT_INHERITED_ENV_VARS` already covers them.
- A test runs a fixture check that prints its environment names, with fake `OPENROUTER_API_KEY` and `GITHUB_TOKEN` set in the parent, and asserts neither appears.
- Document what the allowlist doesn't stop (network access, reading files outside the worktree) in `SECURITY.md`, from the open source checklist.

### Out of scope

- Sandboxing checks from the network or the filesystem, such as a container. Worth a plan once a user asks to run the factory on a shared machine.

## Definition of done

- [x] Tests written first (TDD) and passing: a check never sees `OPENROUTER_API_KEY`, `GITHUB_TOKEN` or any other variable outside the allowlist
- [x] A test showing a check still passes with the allowlist, on the fixture repo
- [x] Passes on Windows in CI: the epic PR, #175
- [x] Typecheck, lint and the relevant tests pass
- [x] `plans/CODE-FACTORY/OVERVIEW.md` says what a check's environment holds
