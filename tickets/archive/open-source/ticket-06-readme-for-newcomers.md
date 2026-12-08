# A README for newcomers: install, try, use, fork

Branch: `feature/open-source--readme`, from `epic/open-source`. Open source phase, ticket 6, worked before [ticket 05](../../open-source/ticket-05-openrouter-rehearsal.md). See [`plans/OPEN-SOURCE.md`](../../../plans/OPEN-SOURCE.md).

## What is the problem we are trying to solve?

The README explains the problem and the architecture well, but a visitor can't easily answer the questions they arrive with: what state is this in, how do I install it, how do I try it without my own server, how do I point it at my server, and how do I fork it and run the tests. That information is spread across `## Run it`, `plans/PIPELINE/DEMO.md` and `.claude/CLAUDE.md`, and some of it assumes you know the repo.

## Who is impacted?

Everyone who finds the repo once it's public: people trying the tool, MCP server maintainers who want to use it, and contributors who want to fork it.

## Why it's important or urgent?

The README is the first thing a visitor reads. It's on the open source checklist ("README quick start for a stranger, and a status line"), and it should be right before the demo is rehearsed through OpenRouter, so ticket 05 can check its steps.

## What is the proposed solution?

Restructure the README around a visitor's questions, in this order:

1. What it is and its status, in a few lines: phase 0, not on npm, the licence still to be decided, and Windows checks running slower ([#154](https://github.com/Dylan-Will-Leo/self-maintaining-mcp/issues/154)).
2. Why it exists, and how it works (kept, shortened).
3. Install: what you need, from a clone or a packed package.
4. Try it: the demo, first the steps that need no model, then the ones that do.
5. Use it on your own server: the server folder, the files in the server's repo, and each command.
6. Models and keys.
7. Fork and contribute: fork, clone, build, test, the ticket and PR workflow, and where to report a vulnerability.

## Technical approach

- Rewrite `README.md`. Keep the facts that live elsewhere where they are, and link to them: `plans/PIPELINE/DEMO.md` for the full demo, `plans/PIPELINE/OVERVIEW.md` for command details, `.claude/CLAUDE.md` for the full workflow, `SECURITY.md`.
- Say plainly what doesn't work yet for an outside user: the package isn't on npm, so `templates/github/collect-spec.yml`'s `npx self-maintaining-mcp` doesn't work yet, and `withUsage` isn't exported from the package.
- Check every command in the README against the CLI's usage, and every link from GitHub's view of the repo.

### Out of scope

- `CONTRIBUTING.md` and issue and PR templates: their own checklist item. The README's fork section links to `.claude/CLAUDE.md` until then.
- Exporting `withUsage` from the package, and publishing to npm: pipeline phase 1.

## Definition of done

- [x] `README.md` answers, in order: what it is and its status, why, how it works, install, try the demo, use on your own server, models and keys, fork and contribute
- [x] Every command in the README runs as written: the install and demo commands were run from a clean folder, and the rest match `self-maintaining-mcp`'s usage
- [x] Every link in the README resolves
- [x] `plans/OPEN-SOURCE.md` lists this ticket, and ticks the README item of its checklist
