# CLI UI

A terminal interface people enjoy using and can show in a screenshot: readable summaries, live progress while the agents work, and an interactive shell like Claude Code's, which opens with our own banner. Today every command prints one line of JSON and nothing else.

## Goal

- A person running a command in a terminal sees what it found, or what the agents are doing, without opening a report.
- `self-maintaining-mcp` with no command, in a terminal, opens an interactive shell: a banner, then a prompt that runs the commands, with history and tab completion.
- Scripts and CI see no change: when stdout isn't a terminal, or with `--json`, it stays one JSON line per command.
- A recorded demo GIF for the README, re-recordable from a script in the repo.

## Scope

- In: terminal summaries for `spec`, `adapt`, `replay`, `collect`; live progress for `factory`; output modes; the interactive shell; its banner; the demo recording.
- Out: a web UI — the reports and draft PRs already are the shareable output.
- Out: changing the JSON line or the exit codes — other tools and CI depend on them.

## Design

- **One output per stream.** When stdout is a terminal, a command prints its summary there instead of the JSON line, unless `--json` is passed. When stdout is a pipe or a file, it prints the JSON line, and the summary goes to stderr if stderr is a terminal. `bin.ts` sets `isTty` and `stdoutIsTty` from `process.stderr` and `process.stdout`; tests pass them in. See [ticket 15](../../tickets/archive/pipeline/ticket-15-output-modes.md).
- **Colour** comes from `picocolors`, off when `NO_COLOR` is set. A summary only ever goes to a terminal.
- **Renderers are pure:** `renderAdaptSummary(report, options) → string` and the like, in `src/pipeline/ui/`, so tests compare strings, with colour off.
- **The builders decide a summary, once.** `adaptSummary`, `specSummary` and `collectSummary` turn a report into a colourless view model: header, findings most urgent first, counts by urgency, dead letters, cost and report path. The terminal renderers and the web UI's report page both draw that model, so the two can't disagree. Showing at most 10 findings is the terminal renderer's choice.
- **`factory` progress comes from its traces.** The command wraps the run's `TraceSink`: each trace is written as today and also updates the progress view. The code factory doesn't change.
- **The shell runs each command as a child of the same binary**, so a command behaves the same typed in the shell or in a script, and Ctrl-C stops the command without closing the shell. Running in-process through `runCli` would need cancellation in every command. The shell takes the runner as a dependency: tests run commands in-process.
- **The shell uses `node:readline`**, not Ink. It has history, tab completion and Ctrl-C handling built in, and adds no dependency. The live views already redraw with ANSI cursor moves, so nothing needs React.

## Steps

1. Terminal summaries for `spec`, `adapt`, `replay` and `collect` — [ticket 10](../../tickets/archive/pipeline/ticket-10-terminal-summaries.md). Done.
2. Live `factory` progress — [ticket 11](../../tickets/archive/pipeline/ticket-11-factory-progress.md). Done.
3. The interactive shell — [ticket 12](../../tickets/archive/pipeline/ticket-12-interactive-shell.md). Done; Windows is checked by CI on the epic PR.
4. The shell's banner — [ticket 13](../../tickets/archive/pipeline/ticket-13-startup-banner.md). Done.
5. A recorded demo for the README — [ticket 14](../../tickets/archive/pipeline/ticket-14-demo-recording.md). Done.
6. Output modes: the summary in a terminal, JSON for scripts and with `--json` — [ticket 15](../../tickets/archive/pipeline/ticket-15-output-modes.md). Done.
