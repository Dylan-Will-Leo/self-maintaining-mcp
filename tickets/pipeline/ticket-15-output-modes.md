# Output modes: the summary in a terminal, JSON for scripts

Branch: `feature/cli-ui--output-modes`, from `epic/cli-ui`. Step 6 of the [CLI UI plan](../../plans/PIPELINE/CLI-UI.md). Depends on [terminal summaries](../archive/pipeline/ticket-10-terminal-summaries.md).

## What is the problem we are trying to solve?

In a terminal, `adapt`, `spec`, `replay` and `collect` print two things: the JSON line on stdout, then the summary on stderr. The JSON is a wall of text above the summary and says the same thing in a form meant for scripts. A person wants the summary; a script wants the JSON. Today each gets both.

## How to reproduce?

1. `npm run build && npm run demo:setup -- --out <dir>`
2. From `<dir>`, in a terminal: `npx self-maintaining-mcp adapt --server servers/orders --rules-only`
3. Expected: the summary only. Actual: five wrapped lines of JSON, then the summary. See the screenshot in PR #176.

## Who is impacted?

Anyone running the CLI by hand, and every screenshot, README image and demo recording of it.

## What is the proposed solution?

Each command picks one output for stdout, the way `gh` and `kubectl` do:

| stdout is | `--json` | stdout gets | stderr gets |
|---|---|---|---|
| a terminal | no | the summary | errors only |
| a terminal | yes | the JSON line | errors only |
| a pipe or a file | either | the JSON line | the summary, if stderr is a terminal |

- `adapt ... | jq`, `$(adapt ...)`, `adapt ... > out.json` and CI all get the JSON line as today. `> out.json` still shows the summary in the terminal.
- `--json` is accepted by every command, so a script that runs in a terminal can ask for JSON.
- Exit codes don't change.

## Technical approach

- `TerminalDeps` gains `stdoutIsTty: boolean`, set in `bin.ts` from `process.stdout.isTTY`, like `isTty` for stderr. Width comes from the stream the summary goes to.
- `printSummary` becomes `printResult(deps, { json, render })` in `src/pipeline/ui/terminal.ts`: it applies the table above. Each command calls it instead of `deps.stdout(JSON.stringify(...))` plus `printSummary`.
- `defineCommand` adds `--json` to every command's options, so no command repeats it, and passes it to `run`.
- Commands without a summary yet (`collect-spec`, `pr-outcome`, `learn`, and `factory` until [ticket 11](../archive/pipeline/ticket-11-factory-progress.md)) keep printing JSON in every mode.
- Risk: a script run in a pty that parses stdout, such as `expect`, now gets the summary. It needs `--json`. CI runners give no terminal, so CI is unaffected.

### Out of scope

- The interactive shell's output: [ticket 12](ticket-12-interactive-shell.md) already shows the summary and hides the JSON.

## Definition of done

- [ ] Tests written first (TDD) and passing: each row of the table, for `adapt` and `collect`
- [ ] A test showing stdout not a terminal gives the same JSON line as before this ticket
- [ ] `bin.e2e.test.ts` still parses the JSON from the spawned binary, whose stdout is a pipe
- [ ] Typecheck, lint, build and the relevant tests pass
- [ ] `plans/PIPELINE/OVERVIEW.md` `### CLI` documents `--json` and the table
- [ ] `docs/images/cli-adapt-summary.png` re-taken without the JSON line
