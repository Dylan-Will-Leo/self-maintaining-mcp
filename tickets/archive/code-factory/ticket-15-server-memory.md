# Server memory

Branch: `feature/code-factory-phase-1--server-memory`, from `epic/code-factory-phase-1`. Ticket 15 of 17. Depends on [memory store](ticket-05-memory-store.md).

## What is the problem we are trying to solve?

Some knowledge only holds for one MCP server's repo: where its tools are registered, how its tests are laid out, a convention its reviewers insist on. Putting it in a specialist's lessons would leak it into every other server's runs.

## Who is impacted?

Specialists working on a server they have changed before, and maintainers who don't want to repeat the same review comment.

## What is the proposed solution?

A memory folder per MCP server, with an index that says which agents need each entry, so an agent loads only what applies to it.

## Technical approach

- `memory/servers/<server>/INDEX.md`: one line per entry, `- [Title](file.md) — agents: tool-design, reviewer — one-line hook`.
- `memory/servers/<server>/<topic>.md`: one fact per file, with frontmatter `name`, `version`, `description`, `agents`.
- `MemoryStore.load(agent, server, analyser?)`:
  - reads the server's `INDEX.md`, then loads only the entries listing that agent;
  - returns them in `AgentMemory.server`;
  - throws `InvalidMemoryFile` when the index names a file that doesn't exist, or the file's `agents` don't match its index line.
- A server with no folder loads no server memory and doesn't throw.
- Fixture: `fixtures/memory/servers/orders/`, with one entry for `tool-design` and one for `reviewer`.

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] `load('tool-design', 'orders')` returns only the `tool-design` entry, and `load('reviewer', 'orders')` only the reviewer one
- [x] A server with no folder returns `server: []`
- [x] An index line pointing at a missing file, or with mismatched `agents`, throws `InvalidMemoryFile` (`it.each`)
- [x] Traces record the server memory version an agent loaded: `AgentMemory.versions.server`, the `INDEX.md` version, which [traces](../../code-factory/ticket-14-traces-and-pr-outcomes.md) copy into `Trace.versions.server`
- [x] Typecheck, lint and tests pass
- [x] Server memory in `plans/CODE-FACTORY/OVERVIEW.md` and the glossary entry in `plans/OVERVIEW.md` match what was built
