# An installable package

Branch: `feature/open-source--installable-package`, from `epic/open-source`. Open source phase, ticket 4. See [`plans/OPEN-SOURCE.md`](../../../plans/OPEN-SOURCE.md).

## What is the problem we are trying to solve?

The CLI only runs from a clone: `node dist/bin.js` in this repo. `package.json` has `"private": true`, version `0.0.0`, no `license`, `repository` or `files`. Nothing checks that the package, once packed, installs and runs on its own, without `fixtures/`, `config/` or `memory/` from the repo.

## Who is impacted?

Anyone who wants to try the tool without cloning it.

## Why it's important or urgent?

The first thing a visitor to a public repo does is try to run it. Publishing to npm is phase 1, but the package has to work before that, and finding out which runtime files it needs is cheaper now.

## What is the proposed solution?

`npm pack` produces a package that installs into an empty folder and runs every command's usage, with the files it needs at runtime and nothing else.

## Technical approach

- `package.json`: `files` (`dist`, `config`, `memory`, `templates`, `LICENSE`, `README.md`), `license`, `repository`, `description`, `engines.node`. Keep `"private": true` until the publish decision.
- Runtime paths: `DEFAULT_SETTINGS_PATH`, the memory folder and the PR templates resolve from the package root, not from the working directory.
- `src/pipeline/pack.e2e.test.ts`: builds, `npm pack`s into a temp folder, installs it, and runs `self-maintaining-mcp` with no arguments (usage, exit 2) and `adapt --rules-only` on a copy of `fixtures/servers/orders`.

### Out of scope

- Publishing to npm or as a GitHub Action: phase 1, in `plans/PIPELINE/OVERVIEW.md`.

## Definition of done

- [x] Tests written first (TDD) and passing: the packed package installs and runs `adapt --rules-only` from outside the repo
- [x] A test showing the package holds no `fixtures/`, `src/` or `test/` files
- [x] Passes on Windows in CI: the epic PR, #175
- [x] Typecheck, lint, build and the relevant tests pass
- [x] README `## Run it` covers installing from a packed package
