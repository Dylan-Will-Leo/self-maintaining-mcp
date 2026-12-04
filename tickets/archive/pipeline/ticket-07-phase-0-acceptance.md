# Pipeline phase 0 acceptance

Branch: `feature/pipeline-phase-0--acceptance`, from `epic/pipeline-phase-0`. Phase 0, ticket 7. Depends on tickets 1 to 6.

## What is the problem we are trying to solve?

Each command is tested in process with fakes. Nothing checks that the built binary starts, finds its commands, reads the environment only where it should, and keeps stdout to its JSON summary.

## Who is impacted?

Anyone installing and running the CLI, and the epic PR into `main`.

## What is the proposed solution?

One end-to-end test runs the built `dist/bin.js` as a child process on fixtures, plus a written walkthrough in the README so a new person can run every command.

## Technical approach

- `src/pipeline/bin.e2e.test.ts`, after `npm run build`, with an environment holding only `PATH`:
  - No command, and an unknown command, exit `2` with usage listing every command.
  - `adapt --rules-only` on a copy of `fixtures/servers/orders` exits `0`, writes both report files, and prints one JSON line on stdout.
  - `spec` on the same folder with an `api/v1` observation exits `0` with zero findings.
  - `factory --dry-run` exits `1` naming the missing model variable, without touching the repo.
- Remove the deprecated `collect --config --log` flags from ticket 02.
- README `## Run it`: build, create a server folder, then `collect`, `spec`, `adapt --rules-only`, `factory --dry-run`, with the environment variables each needs.
- Tick PIPELINE plan step 7 and set every phase 0 row in the CLI table to built.

## Definition of done

- [x] End-to-end test passes: locally on macOS; Ubuntu and Windows run it in CI on the epic PR into `main`
- [x] No test spawns a real MCP server or calls OpenRouter or GitHub
- [x] Every command keeps stdout to its JSON summary; logs go to stderr
- [x] README walkthrough runs as written against `fixtures/servers/orders`: `collect-spec`, `spec` and `adapt --rules-only` by hand; `factory --dry-run` with a stand-in `claude`; `collect` needs the real API, so its `--server` form is covered by `collect.e2e.test.ts`
- [x] Typecheck, lint, build and the relevant tests pass
- [x] PIPELINE plan step 7 ticked: the CLI table matches what was built
