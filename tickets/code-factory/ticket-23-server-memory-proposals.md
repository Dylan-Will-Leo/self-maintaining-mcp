# Learning loop proposes server memory entries

Branch: `feature/code-factory-phase-3--server-memory-proposals`, from `epic/code-factory-phase-3`. Phase 3, ticket 23. Depends on [fixture check](../archive/code-factory/ticket-19-fixture-check.md).

## What is the problem we are trying to solve?

Server memory, `memory/servers/<server>/`, tells agents a repo's layout, conventions and gotchas, but it is written by hand. When reviewers keep making the same comment on one server's PRs, such as "this repo puts tool tests in `test/tools/`", it should become a server entry for the agents that need it, not a lesson every server pays for.

## Who is impacted?

Agents working on servers with their own conventions, and maintainers of those servers.

## What is the proposed solution?

The learning loop splits its patterns by server. A recurring comment seen only on one server becomes a proposed server memory entry, marked for the agents it applies to. A person approves it in the PR.

## Technical approach

- `Pattern` gains `server?: string`. A recurring comment whose work items are all on one server is a server pattern. Comments across servers stay lesson patterns.
- New proposal kind: `{ kind: 'add-server-entry'; server; title; text; agents; sources }`. The `learner` words it; `agents` must be `MemoryAgent` names, validated with zod.
- The PR adds `memory/servers/<server>/<slug>.md` with frontmatter `name`, `version`, `description`, `agents`, adds its line to `INDEX.md` and bumps the index's version, so `createFileMemoryStore` loads it unchanged.
- The fixture check doesn't apply, since fixtures are other servers. Instead the proposal must cite at least `minOccurrences` work items on that server.
- The server name is checked as one folder name, as `MemoryStore` does.

## Definition of done

- [ ] Tests written first (TDD): a comment recurring on 3 work items of one server proposes one entry; the same comment across two servers proposes a lesson instead
- [ ] The proposed files pass `createFileMemoryStore` and load only for the marked agents
- [ ] An unknown agent name or a server name with a path separator is dropped
- [ ] Typecheck, lint and the relevant tests pass
- [ ] Code factory `### Learning loop` updated
