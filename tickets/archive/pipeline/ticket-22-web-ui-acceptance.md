# Check the web UI end to end, and document it

Branch: `feature/web-ui--acceptance`, from `epic/web-ui`. Step 7 of the [web UI plan](../../../plans/PIPELINE/WEB-UI.md). Depends on every other web UI ticket.

## What is the problem we are trying to solve?

Each ticket tests its part in process. Nothing checks that the built binary serves the page, that a job started there writes the same report the CLI writes, or that a newcomer can find out how to open it.

## Who is impacted?

Everyone who tries the web UI, and reviewers of the epic PR.

## What is the proposed solution?

An end-to-end test of the built binary, a section in the demo and README, and a screenshot.

## Technical approach

- `src/pipeline/web.e2e.test.ts`: start `dist/bin.js ui` on a temp copy of the `demo:setup` folder with only `PATH` in its environment and port `0`. Read the URL from stderr, then with `fetch`: load `/`, start `adapt --rules-only` as a job, wait for `done`, and load its report page.
- The same test runs `dist/bin.js adapt --rules-only` on a second copy and checks both reports are the same, apart from `generatedAt`.
- `plans/PIPELINE/DEMO.md` gets a web UI section after the CLI steps. The README gets two lines and a screenshot under "Try the demo".
- Mark the web UI plan's steps done.
- As built, the test runs the job on one copy of the demo folder and the CLI on another, with the same window, and compares the reports without `generatedAt`. It also checks that a request without the token is `403`.
- Passes on Ubuntu, Windows and macOS in the epic PR's CI, run 49902007154.

## Definition of done

- [x] The end-to-end test passes on Ubuntu, Windows and macOS in the epic PR's CI
- [x] A job and the CLI write the same report on the same folder
- [x] `DEMO.md` and the README describe the web UI, with a screenshot from the demo folder
- [x] Typecheck, lint, build and the relevant tests pass
- [x] The web UI plan, the PIPELINE overview and `.claude/MAP.md` match what was built
