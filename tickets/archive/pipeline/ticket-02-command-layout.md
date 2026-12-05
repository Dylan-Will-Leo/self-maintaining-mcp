# Move the CLI commands to `src/pipeline/`

Branch: `feature/pipeline-phase-0--command-layout`, from `epic/pipeline-phase-0`. Phase 0, ticket 2 of 8. Depends on [server folder](../archive/pipeline/ticket-01-server-folder.md).

## What is the problem we are trying to solve?

`collect` and `collect-spec` live in `src/api/cli/` and each parses its own flags, reads its own files and prints its own usage. Adding five more commands the same way spreads CLI code over every area. `collect` also takes `--config` and `--log` paths, while every new command takes `--server`.

## Who is impacted?

Anyone running or adding a command.

## What is the proposed solution?

All commands live in `src/pipeline/commands/`, share one way to parse flags, load the server folder and report errors, and `collect` takes `--server` like the rest. `collect-spec` keeps its flags, since it runs in the company's CI with no server folder.

## Technical approach

- Move `src/api/cli/collect.ts` and `collect-spec.ts`, with their tests, to `src/pipeline/commands/`. Move `src/cli.ts` to `src/pipeline/cli.ts`. They import `API` through `src/api/index.ts` only.
- `src/pipeline/command.ts`: a `defineCommand({ name, usage, options, run })` helper over `node:util` `parseArgs`. It returns `2` with usage on a missing or unknown flag, and `1` with the message when `run` throws a known error (`InvalidServerFolder`, `InvalidSpec`, `InvalidReport`). Unknown errors keep their stack on stderr.
- `collect --server <dir> [--gateway-log <file>]` reads `api.yaml` and appends to `observations.jsonl` in the folder. Keep `--config` and `--log` working until ticket 07, printing a deprecation line to stderr, so `templates/` and any schedule keep running.
- `src/bin.ts` builds `CommandDeps` once and registers commands from `src/pipeline/index.ts`.
- Update the [API `collect` contract](../../plans/API/OVERVIEW.md#collect) to `--server`, and point it at the PIPELINE CLI table.

## Definition of done

- [x] Existing `collect` and `collect-spec` tests pass unchanged after the move, apart from imports
- [x] Tests written first for `defineCommand`: exit `2` on bad flags, `1` on a known error, `0` on success
- [x] `collect --server fixtures/servers/orders` appends observations to the folder's log
- [x] Nothing in `src/api/` parses CLI flags or prints usage
- [x] Typecheck, lint, build and the relevant tests pass
- [x] API and PIPELINE plans updated
