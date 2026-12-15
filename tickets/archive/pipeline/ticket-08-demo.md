# CLI demo and first real-model run

Branch: `feature/pipeline-phase-0--demo`, from `epic/pipeline-phase-0`. Phase 0, ticket 8, last. Depends on [phase 0 acceptance](ticket-07-phase-0-acceptance.md) and [local Claude Code models](ticket-09-claude-code-model.md).

## What is the problem we are trying to solve?

After tickets 01 to 07 every command runs, but only against fakes:
- **No real model has ever run.** Every test uses hand-written demo responses in `fixtures/llm/`. The adapt agent's model steps and every code factory agent have never seen a real OpenRouter response, so a first real run will likely surface prompt or schema problems as dead letters or failed work items.
- **There's no demo setup.** The CLI needs a real git repo for the MCP server and a server folder pointing at it. Only `createRepoFixture` builds one, in a temp dir, for tests.
- **Nobody has written down the demo.** Which commands to run, in which order, and what to expect at each step.

## Who is impacted?

Anyone showing the software to a company, a teammate or an investor, and the first company we run it for.

## What is the proposed solution?

- `npm run demo:setup` builds a ready-to-run demo from the `orders` fixtures: a git repo for the MCP server and a server folder pointing at it.
- `plans/PIPELINE/DEMO.md` is the demo script: each command, what it shows and its expected output.
- One rehearsal with real models, with fixes for whatever breaks, and the outputs saved as the first recorded LLM fixtures.

## Technical approach

- `scripts/demo-setup.ts` (`npm run demo:setup -- --out <dir>`), using `createRepoFixture` from `src/code-factory/repo-fixture.ts` (moved there by code factory ticket 19):
  - `<dir>/repos/orders-mcp/`: a git repo from `mcp/loose-schema`, `config/healthy` and `api/v1`, with one commit on `main`, its own copy of `node_modules` (not a symlink), and a `src/stdio.ts` entry point for `tools.command`.
  - `<dir>/servers/orders/`: `pipeline.yaml` pointing at the repo, `api.yaml`, `usage.jsonl` copied from `logs/overused-tool.jsonl`, and an `observations.jsonl` seeded with the `api/v1` spec.
  - Refuses a non-empty `--out`. Prints the next command to run.
- `plans/PIPELINE/DEMO.md`, the demo script:
  1. `collect-spec` with `api/v2-required-field`: the API changed.
  2. `spec`: the spec report shows `create_refund` breaking.
  3. `adapt`: the adapt report shows the loose schema and the overused tool.
  4. `factory --dry-run` with both reports: commits on a `code-factory/` branch; show them with `git log -p`.
  5. Optional: `factory` without `--dry-run` against a throwaway GitHub repo, opening a real draft PR.
  - The environment each step needs (`OPENROUTER_API_KEY`, `ADAPT_MODEL_*`, `ADAPT_MODEL_PRICES`, `GITHUB_TOKEN`), the expected cost, and what to do when a step dead-letters.
- Real-model rehearsal, run by hand, never in CI. With no OpenRouter key, it runs with `ADAPT_MODEL_PROVIDER=claude-code`:
  - Run the script end to end with the models from the code factory plan's starting table and `maxCostUsd: 5`.
  - Fix each prompt or output schema that fails, one commit per fix with a test against the new recording.
  - Save the real responses as `fixtures/llm/<analyser or agent>-real-<case>.json`, redacted, beside the demo responses. Tests use them as recorded responses; no test calls OpenRouter.
  - Record the run's cost and duration per step in `DEMO.md`.

## Out of scope

- The `run` command that chains every step — phase 1.
- Replacing every demo LLM fixture with recordings — phase 1. This ticket records only what the demo exercises.

## Definition of done

- [x] Tests written first (TDD) for `demo:setup`: the folder loads with `loadServerFolder`, the repo is clean on `main`, `tools.command` lists the `loose-schema` tools; a non-empty `--out` is refused
- [x] `adapt --rules-only`, `spec` and `factory --dry-run` (with the fake model) run on the demo folder in an end-to-end test, `test/demo.e2e.test.ts`. `factory` uses the `loose-schema` report, the only one with recorded replies for every step
- [x] Rehearsal done with real models (`haiku` through `claude-code`): every step in `DEMO.md` runs without a dead letter, and each committed work item's checks pass. 3 of 4 work items were left for a person, with reasons
- [x] Real responses recorded and redacted; tests pass against them with no network
- [x] `DEMO.md` lists expected output, cost and duration from the rehearsal
- [x] Typecheck, lint, build and the relevant tests pass
- [x] README `## Status` and PIPELINE plan step 9 updated
