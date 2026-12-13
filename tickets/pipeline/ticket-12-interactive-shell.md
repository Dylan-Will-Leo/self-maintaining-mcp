# An interactive shell

Branch: `feature/cli-ui--interactive-shell`, from `epic/cli-ui`. Step 3 of the [CLI UI plan](../../plans/PIPELINE/CLI-UI.md). Depends on [terminal summaries](../archive/pipeline/ticket-10-terminal-summaries.md) and [factory progress](../archive/pipeline/ticket-11-factory-progress.md).

## What is the problem we are trying to solve?

Using the CLI means remembering 8 commands and their flags, and retyping `--server` on every one. With no command it prints usage and exits.

## Who is impacted?

Anyone using the CLI by hand, especially for the first time.

## What is the proposed solution?

`self-maintaining-mcp` with no command, in a terminal, opens a shell like Claude Code's: a banner, then a prompt that takes commands, with history, tab completion and a remembered server folder.

```
❯ /server ~/demo/servers/orders
  server folder: orders (repo ~/demo/repos/orders-mcp)
❯ adapt --rules-only
  …the adapt summary…
❯ factory --report latest --dry-run
```

- Commands are typed as on the command line, without the program name. `--server` defaults to the shell's server folder.
- Slash commands: `/server <dir>` sets the server folder, `/help` lists commands and flags, `/reports` lists the latest reports, `/exit` leaves.
- Tab completes commands, flags, report files and paths. Up and down walk the history, kept in `~/.self-maintaining-mcp/history`.
- `--report latest` picks the newest report of each kind in the server folder.

Outside a terminal, no command still prints usage and exits `2`, as today.

## Technical approach

- Decide Ink or `node:readline`, the [plan's open question](../../plans/PIPELINE/CLI-UI.md#open-questions), and say why in the PR. Ink gives live layout and input handling, and is what Claude Code uses; `node:readline` adds no dependency.
- `src/pipeline/shell/`: parse a line into a command and arguments (quotes included), add the shell's `--server`, run it through `runCli` with the same deps as `bin.ts`. The parsing and completion are pure functions, tested without a terminal.
- Ctrl-C stops the running command, not the shell. Ctrl-D or `/exit` leaves.
- A command's JSON line isn't shown in the shell; its summary is.

## Definition of done

- [x] Tests written first (TDD) and passing: line parsing, `--server` defaulting, `--report latest`, completion of commands, flags and report files
- [x] A test running the shell on a fake terminal: `/server`, then `adapt --rules-only` on the `orders` fixture, then `/exit`
- [x] A test showing no command outside a terminal still exits `2` with usage
- [x] Typecheck, lint, build and the relevant tests pass
- [ ] The same on Windows: CI runs it on the epic PR into `main`, as PRs into an epic don't run CI
- [x] README and `plans/PIPELINE/OVERVIEW.md` `### CLI` describe the shell
