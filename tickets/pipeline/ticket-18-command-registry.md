# One command registry for the CLI, the web UI and the shell

Branch: `feature/web-ui--command-registry`, from `epic/web-ui`. Step 3 of the [web UI plan](../../plans/PIPELINE/WEB-UI.md). Starts once `epic/cli-ui` is merged into `main` and `main` into `epic/web-ui`: it changes `src/bin.ts` and `src/pipeline/command.ts`, as tickets 10 and 15 there do.

## What is the problem we are trying to solve?

The commands are wired up inside `src/bin.ts`, as closures over `process.stdout`. Nothing else can run them with its own output, or ask what flags a command takes. The web UI needs both, to run a command as a job and to draw its form. So does the shell ([ticket 12](../archive/pipeline/ticket-12-interactive-shell.md)) for tab completion. Without one registry, each would wire the commands again, and they would drift.

## Who is impacted?

Whoever adds or changes a command: today one place, and it must stay one place.

## What is the proposed solution?

One function builds every command with what it needs, and each command describes itself: a one-line summary, usage, options and required flags. The CLI, the web UI and the shell all run commands from it. Nothing changes for someone using the CLI.

## Technical approach

- `defineCommand` takes a `summary` and an optional `confirm`, and returns a `RegisteredCommand`: `{ info: CommandInfo; run(argv, io) }`, as in the plan's types. `run` takes the command's `stdout` and `stderr` as `CommandIo`, so one registry serves the CLI and many jobs.
- `createCommands(deps: RegistryDeps) → Record<string, RegisteredCommand>` in `src/pipeline/registry.ts`. `RegistryDeps` holds what `bin.ts` builds today: `env`, `run`, `fetch`, `clock`, `sleep`, files, `memoryDir` and the factories. `bin.ts` builds `RegistryDeps` from `process`, calls `createCommands`, and gives `runCli` the result.
- `runCli` prints the summaries in its usage text, from `info`.
- `confirm`: `factory` is `{ unless: 'dry-run' }`, `learn` is `'always'`. `collect-spec` is marked CLI only, since it runs in the company's CI.
- A parity test: every command in the registry has a summary, and its `info.options` equal the options its parser accepts.

## Definition of done

- [ ] Tests written first (TDD) and passing: `createCommands` with fakes runs `adapt --rules-only` on `fixtures/servers/orders` with captured `io`, and two runs with different `io` don't mix output
- [ ] The parity test above
- [ ] `bin.e2e.test.ts` passes unchanged: same JSON, same exit codes, same usage on a bad flag
- [ ] Typecheck, lint, build and the relevant tests pass
- [ ] PIPELINE `## Types` and the `defineCommand` note under the CLI table updated; `.claude/MAP.md` lists `registry.ts`
