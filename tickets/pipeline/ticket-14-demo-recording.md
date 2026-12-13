# A recorded demo for the README

Branch: `feature/cli-ui--demo-recording`, from `epic/cli-ui`. Step 5 of the [CLI UI plan](../../plans/PIPELINE/CLI-UI.md). Depends on the [shell](ticket-12-interactive-shell.md) and its [banner](../archive/pipeline/ticket-13-startup-banner.md).

## What is the problem we are trying to solve?

The README has no picture of the tool working. A visitor has to install it and run the demo to see what it does.

## Who is impacted?

Everyone who visits the repo.

## What is the proposed solution?

A short GIF at the top of the README: the shell opening, `spec` and `adapt` finding problems in the demo server, and `factory` fixing them live. It's recorded from a script in the repo, so anyone can re-record it when the output changes.

## Technical approach

- A [vhs](https://github.com/charmbracelet/vhs) tape, `scripts/demo.tape`, run on a fresh `npm run demo:setup` folder. The recording uses `--rules-only` for `adapt`; `factory` needs a model, so the tape notes which provider recorded it.
- `npm run demo:record` sets up the folder and runs the tape. It writes `docs/demo.gif`, kept under 2 MB.
- The README shows the GIF under the badges, with alt text.

### Out of scope

- Recording in CI: it needs a model and a key.

## Definition of done

- [ ] `npm run demo:record` produces `docs/demo.gif` from a clean clone, with the steps in `plans/PIPELINE/DEMO.md`
- [ ] The README shows it, with alt text
- [ ] `plans/PIPELINE/DEMO.md` says how to re-record it and what it costs in model calls
