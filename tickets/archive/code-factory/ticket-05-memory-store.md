# Memory store and first agent skills

Branch: `feature/code-factory--memory-store`, from `epic/code-factory`. Ticket 5 of 17. Depends on [shared code](ticket-01-shared-code.md).

## What is the problem we are trying to solve?

Each agent needs its own instructions, and a specialist needs a playbook for each analyser it fixes. They have to be versioned files a person can review, separate from `.claude/skills/`, and an agent must load only what its work item needs.

## Who is impacted?

Every agent in the code factory, and the learning loop, which edits these files later.

## What is the proposed solution?

Add the `memory/` folder with the first agents' skills, and a store that loads one agent's memory for one work item.

## Technical approach

- Seed `memory/agents/` for the agents ticket 6 needs:
  - `tester/SKILL.md`, `reviewer/SKILL.md`. The orchestrator is code and has no memory;
  - `tool-design/SKILL.md` and `tool-design/skills/tool-schema.md`.
  - Each agent gets an empty `lessons.md`.
- Every file starts with frontmatter: `name`, `version` and `description`, validated by `MemoryFileSchema` (zod).
- `SKILL.md` holds the agent's role, rules, the tools it may use and its budget. The reviewer's skill says to check the target repo's `CLAUDE.md` or `AGENTS.md` and lint config, not our `.claude/skills/review`.
- `src/code-factory/memory-store.ts` exports `createFileMemoryStore(root)`, implementing `MemoryStore`:
  - `load(agent, server, analyser?)` returns the agent's `SKILL.md`, the analyser skill if there is one, the lessons and their versions.
  - It returns `server: []` until [server memory](../../code-factory/ticket-15-server-memory.md).
  - It throws `InvalidMemoryFile` naming the file and the zod path.
- Reading only: nothing in the code factory writes `memory/` except the learning loop's PR.

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] Every file under `memory/agents/` parses (`it.each` over the folder)
- [x] `load('tool-design', 'orders', 'tool-schema')` returns its skill, the `tool-schema` playbook, empty lessons and every version
- [x] `load` for an analyser with no playbook returns no analyser skill and doesn't throw
- [x] A file with bad frontmatter throws `InvalidMemoryFile`
- [x] Typecheck, lint and tests pass
- [x] The memory layout in `plans/CODE-FACTORY/OVERVIEW.md` matches what was built
