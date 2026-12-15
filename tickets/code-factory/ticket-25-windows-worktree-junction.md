# Windows: removing a worktree empties the linked node_modules

Branch: `fix/pipeline-phase-0--windows-worktree-junction`, from `epic/pipeline-phase-0`.

## What is the problem we are trying to solve?

`openWorkspace` links the repo's `node_modules` into each worktree as a junction. On Windows, `GitClient.removeWorktree` runs `git worktree remove --force`, and Git for Windows follows the junction and deletes the contents of the folder it points to. Every code factory run on Windows empties the target repo's `node_modules`. Expected: only the worktree is removed.

## How to reproduce?

Windows 11, Git 2.52.0.windows.1, Node 24.

1. Make a repo and a worktree with `git worktree add`.
2. Create a junction from `<worktree>/node_modules` to a folder holding a file.
3. Run `git worktree remove --force <worktree>`.

Expected: the folder keeps its file. Actual: the folder is empty. `fs.rm` and `git clean -fd -e node_modules` on the same layout leave it intact.

## Who is impacted?

- Anyone running `factory` or the learning loop on Windows: the target repo's packages are deleted.
- The demo: its repo's `node_modules` links this repo's, so `factory` empties this checkout's `node_modules`.
- `npm test` on Windows: tests that link this repo's `node_modules` delete it mid-run, and later test files fail with `Cannot find module`.

## Why it's important or urgent?

The tool deletes files it doesn't own in the user's repo, and the phase 0 demo can't run on Windows.

## Signals

- A local full test run on Windows on `epic/pipeline-phase-0` deleted `node_modules/@langchain/core`, then failed 100+ tests with `Cannot find module`.

## Technical approach

- `src/code-factory/git-client.ts`: `removeWorktree` unlinks `<worktree>/node_modules` when it is a symlink or junction, then runs `git worktree remove --force`. A real `node_modules` folder is left to git.
- `src/code-factory/run-code-factory.test.ts`: the 4 tests that remove their own checkout with `git worktree remove --force` unlink the junction first.

## Definition of done

- [x] Tests written first (TDD) and passing: `removeWorktree_nodeModulesJunction_leavesTheLinkedFolderIntact` in `git-client.test.ts` fails on Windows without the fix
- [x] A worktree without a linked `node_modules` is still removed: `removeWorktree_thenDeleteBranch_leavesOnlyMain`
- [x] Typecheck, lint and build pass
- [ ] `src/code-factory` tests pass on the final code: an earlier version of the fix passed the full suite on Windows, but the last change (only `ENOENT` is ignored, tests use `rm`) wasn't run
- [x] Code factory plan updated: `GitClient` removes the link before the worktree

## Out of scope

- Windows timeouts in the full suite under load: tests pass alone, separate ticket if Windows CI shows them.
- `bin.e2e.test.ts` failing on an `ExperimentalWarning` for `node:sqlite` on Node 24.13: a Node version issue, not Windows.
