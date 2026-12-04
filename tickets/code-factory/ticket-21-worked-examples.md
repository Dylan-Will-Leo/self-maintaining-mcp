# Worked examples from merged PRs

Branch: `feature/code-factory-phase-3--worked-examples`, from `epic/code-factory-phase-3`. Phase 3, ticket 21. Depends on [fixture check](../archive/code-factory/ticket-19-fixture-check.md).

## What is the problem we are trying to solve?

The memory layout lists `memory/agents/<agent>/examples/<id>.md`, worked examples from merged PRs, but nothing writes or loads them. Lessons are one-line rules, and work history shows only summaries, never a diff. A specialist never sees a full example of a change people merged.

## Who is impacted?

Specialists, especially on findings they rarely see.

## What is the proposed solution?

The learning loop proposes a worked example from a work item whose commit merged with no review comments: the finding titles, the diff summary and the diff itself, redacted. A person approves it in the learning loop's PR, like a lesson. The specialist loads the one example for its work item's analyser.

## Technical approach

- New proposal kind in `src/code-factory/learning-loop.ts`: `{ kind: 'add-example'; analyser; workItem; sources }`. Candidates: committed, approved in its first review round, `merged`, with no human comments. At most one per analyser per run, the newest.
- The example file: frontmatter `name`, `version`, `description`, `analyser`, `sources`; body with the finding titles and the commit's diff, read from the server repo by commit SHA through a new `GitClient.show(repo, commit)`, redacted with the `secret-exposure` rules and capped at 200 lines. A larger diff gives no example.
- **The example comes from a customer repo**, so the PR body flags it for the reviewer to check nothing private is quoted. Examples never leave this repo.
- `MemoryStore.load` returns `example?: string` for the analyser, and `MemoryVersions` gains `example?: number`. Traces record it.
- Fixture check runs with the example applied, as with lessons.
- At most one example per analyser: a new one replaces the old in the same PR.

## Definition of done

- [ ] Tests written first (TDD): fixture traces with a merged, comment-free commit propose one example; a commit with comments or changes requested proposes none
- [ ] A diff over 200 lines, or holding a fake secret, gives no example or a redacted one
- [ ] `MemoryStore` loads the example for its analyser only, and traces record its version
- [ ] Typecheck, lint and the relevant tests pass
- [ ] Code factory `## Memory and learning` updated
