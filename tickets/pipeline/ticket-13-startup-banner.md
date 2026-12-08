# The shell's banner

Branch: `feature/cli-ui--startup-banner`, from `epic/cli-ui`. Step 4 of the [CLI UI plan](../../plans/PIPELINE/CLI-UI.md). Depends on [the interactive shell](ticket-12-interactive-shell.md).

## What is the problem we are trying to solve?

The shell needs a first screen that says what the tool is and what state it's in, and that people recognise in a screenshot, as Claude Code's greeting does.

## Who is impacted?

Everyone who opens the shell, and everyone who sees the README or a post about the project.

## What is the proposed solution?

When the shell opens, it shows a banner: our own wordmark or mascot, the version, then the context a person needs before typing:

- the model provider and models, or "no model set: only `--rules-only` and model-free commands will run"
- the server folder, if the current folder is one, with its latest reports
- one line of help: `/help`, `/server`, `/exit`

The design is still open: an ASCII wordmark of "self-maintaining mcp", a small mascot, or both. Settle it with a mock-up in the PR before building it.

## Technical approach

- `renderBanner(context, options) → string` in `src/pipeline/ui/`, pure, from the version, the model config and the server folder. Narrow terminals get a one-line version.
- The art lives in one file, so it can change without touching the logic.
- Colour as in [ticket 10](../archive/pipeline/ticket-10-terminal-summaries.md), off with `NO_COLOR`.

## Definition of done

- [ ] The design is agreed in the PR, from a mock-up
- [ ] Tests written first (TDD) and passing: the banner with and without a model, with and without a server folder, and in a narrow terminal, as inline snapshots
- [ ] Typecheck, lint, build and the relevant tests pass
- [ ] `plans/PIPELINE/CLI-UI.md` drops the banner open question
