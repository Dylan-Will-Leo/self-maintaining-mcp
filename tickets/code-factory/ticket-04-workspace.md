# Workspace and sandboxed tools

Branch: `feature/code-factory--workspace`, from `epic/code-factory`. Ticket 4 of 17. Depends on [fixtures](../archive/code-factory/ticket-02-fixtures.md).

## What is the problem we are trying to solve?

Coding agents change a customer's repo. They must never touch the current branch, never run arbitrary commands, and never read or write outside the repo. Model output is untrusted, so a bad patch must be rejected before it is applied.

## Who is impacted?

MCP server maintainers whose repos the code factory works on.

## Why it's important or urgent?

This is the safety boundary for everything the coding agents do.

## What is the proposed solution?

A git workspace that refuses a dirty working tree and works on a new branch in a worktree, and a small set of tools that are the only way agents can touch it.

## Technical approach

- `src/code-factory/git-client.ts` exports `createGitClient(run)`, implementing `GitClient` from the plan:
  - `run` is an injected `execFile`, so tests can check the exact git commands.
  - `isClean` uses `git status --porcelain`.
  - `addWorktree` makes branch `code-factory/<server>-<YYYY-MM-DD>` from the clock, in a temp dir.
  - `reset` discards every change since the last commit, with `git reset --hard` and `git clean -fd`.
  - `commit` and `push` work against a local bare remote in tests. No network.
- One worktree per run: every work item uses the same worktree and branch.
- `runCodeFactory` throws `DirtyWorkingTree` before doing anything when `isClean` is false.
- `src/code-factory/tools.ts` builds LangChain tools with zod schemas, bound to one worktree:

  | Tool | Rule |
  |---|---|
  | `read_file`, `search` | Only paths inside the worktree, after resolving `..` and symlinks. Never `.git/` |
  | `apply_patch` | Unified diff. Rejected when any path is outside the worktree, in `.git/`, or the patch is over 400 changed lines |
  | `run_command` | Only `npm test`, `npm run lint`, `npm run typecheck`, with a 5-minute timeout. Output cut to the last 200 lines |

- No tool reaches the network. Only the orchestrator calls GitHub, in ticket 6.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] A repo with an uncommitted change throws `DirtyWorkingTree`, and the repo is unchanged
- [ ] The worktree is on a new branch, and the original branch and working tree are unchanged after a run
- [ ] `read_file` and `apply_patch` reject `../`, absolute paths, symlinks out of the worktree and `.git/` (`it.each`)
- [ ] `apply_patch` rejects a patch over the line limit, and a patch that doesn't apply leaves the worktree unchanged
- [ ] `run_command` rejects anything outside the allowlist, including `npm test; rm -rf ~`
- [ ] `reset` removes edited, added and untracked files, and keeps earlier commits
- [ ] Typecheck, lint and tests pass
- [ ] The workspace bullets in `plans/CODE-FACTORY/OVERVIEW.md` match what was built
