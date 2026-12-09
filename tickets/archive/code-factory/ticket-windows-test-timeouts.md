# Windows CI: git-heavy tests time out

Branch: `fix/windows-test-timeouts`, from `main`.

## What is the problem we are trying to solve?

`build (windows-latest)` fails at random in `src/code-factory/learning-loop.test.ts`. Its tests run real `git` (a bare remote, commits, branches), and spawning `git` is slow on Windows runners. Many tests take 3–4 s there, so some go over Vitest's default 5 s timeout, and which ones changes from run to run. When a test times out, its `afterEach` removes the temp repos while that test's `git` processes are still running in them, so Windows also fails the cleanup with `EBUSY`.

## How to reproduce?

1. Push to `main` or open a PR into `main`.
2. Expected: `build (windows-latest)` passes. Actual: it sometimes fails with `Test timed out in 5000ms` and `EBUSY: resource busy or locked, rmdir '...\Temp\remote-…'`.

## Who is impacted?

Everyone merging into `main`: `ci` goes red for no change of theirs.

## Signals

- `main`, merge of #178: run 48111308457, 3 tests timed out on Windows.
- PR #187 (`epic/code-factory-phase-4`): run 48140477838, a different 3 timed out on Windows.
- The same test took 1.5 s with traces from the database and timed out at 5.05 s with traces from the array, in one run.

## What is the proposed solution?

Give tests more time before they count as hung, and retry temp-folder removal while Windows still has the folder locked.

## Technical approach

- `vitest.config.ts`: `testTimeout` and `hookTimeout` of 30 s. A timeout only sets an upper limit: fast tests don't slow down.
- `src/code-factory/repo-fixture.ts`: `removeFixtureDir(path)` removes a fixture folder and retries on `EBUSY` and `EPERM` (`rm`'s `maxRetries`). Fixture cleanups use it: `createRepoFixture`, `createMemoryRepoFixture`, `createServerFolderFixture` and the bare remotes in `learning-loop.test.ts`.

## Out of scope

- The other `rm(..., { recursive: true })` calls in tests: none of them has failed yet. Move them to `removeFixtureDir` if they do.
- Running fewer test files in parallel on Windows: try it only if 30 s isn't enough.

## Definition of done

- [x] Tests written first (TDD) and passing for `removeFixtureDir` (`src/code-factory/repo-fixture.test.ts`), including that a missing folder is not an error
- [x] `vitest.config.ts` sets `testTimeout` and `hookTimeout`, guarded by `vitestConfig_timeouts_allowSlowGitOnWindows` in `test/toolchain.test.ts`
- [x] Fixture cleanups use `removeFixtureDir`
- [x] Typecheck, lint, build and the relevant tests pass (`src/code-factory`, `src/pipeline`, `test/repo-fixtures`, `test/area-boundaries`, `test/toolchain`)

`build (windows-latest)` passing can only be shown on the PR: it's in the PR's test plan.
