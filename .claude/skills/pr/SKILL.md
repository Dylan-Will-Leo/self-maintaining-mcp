---
name: pr
description: Write a pull request description for self-maintaining-mcp in the project PR format. Use when opening a PR, or when asked to write or update a PR description.
user_invocable: true
---

# PR Writer

Write the PR description so a reader who has never worked on this part of the repo understands it, and a reviewer knows where to look. Wording follows the `docs` skill: short sentences, plain words, real file and type names.

## PR Format

Use these sections, in this order. Omit a section that would be empty.

```md
## Overview

<What this PR does and why, in plain language. Written for someone new to this part of the repo.>

## Technical summary

<How it works: the main modules, types and flow.>

## Notes for reviewer

<Where to look and what to check.>

## Decisions to check

<Choices a reviewer might disagree with.>

## Links

<Ticket, branches, related commits and PRs.>

## Checks

<What ran locally and the result.>
```

### Overview

- Open with the problem in one or two sentences: what was missing or broken, and who it affects.
- Then say what the PR changes, from the user's or agent's point of view.
- Give the context a newcomer needs: which area this sits in (`API`, `MCP`, `CODE-FACTORY`, `PIPELINE`) and how it fits the bigger picture in `plans/OVERVIEW.md`.
- Use everyday words. Explain a project term the first time it appears, in a few words: "a trace (a record of what an agent did in one run)".
- No code, file paths or type names here. Those go in the sections below.

### Technical summary

- The main entry point, by name and file: `runLearningLoop(agent, deps)` in `src/code-factory/learning-loop.ts`.
- The flow as numbered steps when there is one, bullets otherwise.
- Contract changes: new or changed exported functions, types, MCP tools, config keys, model roles.
- Supporting changes in other modules, one bullet each.

### Notes for reviewer

- The key files to read first, in reading order, with one line on what each holds.
- Areas that need a careful look: tricky logic, error handling, anything that writes to a repo or calls a model.
- What is faked in tests and what isn't built yet.
- Known gaps or follow-ups, with a ticket reference when one exists.

### Decisions to check

Include only when the PR made a choice someone could reasonably challenge. One bullet per decision: what was chosen, the alternative, and why.

```md
- Rollback removes only the lessons the current version added, rather than restoring the old file from git. Keeps the change to one file and avoids reading git history.
```

### Links

- Ticket: link to the file, archived or open: `[ticket-16](tickets/archive/code-factory/ticket-16-learning-loop.md)`.
- Branch and target: `feature/code-factory-phase-2--learning-loop` into `epic/code-factory-phase-2`.
- Epic, if any, and the sub-feature PRs it depends on or that build on it.
- Related commits or PRs, by number or short hash, with one line on how they relate.

### Checks

- Lint, typecheck and build results.
- Which tests ran (the files or folders) and the pass count. Say so when only the relevant tests ran locally; CI runs the full suite on PRs into `main`.

## Instructions

1. Read the ticket, `git log <target>..HEAD` and `git diff <target>...HEAD` to learn what changed. The target is `main` or the epic branch.
2. Read `plans/OVERVIEW.md` and the area `OVERVIEW.md` so the overview uses the right terms and context.
3. Write the description using the format above.
4. Re-read it as a newcomer. If the overview needs a code name to make sense, rewrite it.
5. End with the attribution line from the session's system reminder, if there is one.
6. Open or update the PR only when the user asks (`gh pr create --body-file <file>` or `gh pr edit <n> --body-file <file>`).
