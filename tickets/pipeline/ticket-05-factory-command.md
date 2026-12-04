# `factory` command

Branch: `feature/pipeline-phase-0--factory-command`, from `epic/pipeline-phase-0`. Phase 0, ticket 5 of 8. Depends on [adapt command](../archive/pipeline/ticket-03-adapt-command.md) and the code factory's [process tool lister](../archive/code-factory/ticket-18-process-tool-lister.md).

## What is the problem we are trying to solve?

`runCodeFactory` takes 15 dependencies: a model and price per agent, git and GitHub clients, memory, traces, work history, rerun settings and more. Only tests build them, so the code factory has never opened a PR on a real repo.

## Who is impacted?

MCP server maintainers who want fixes, not just reports.

## What is the proposed solution?

`self-maintaining-mcp factory --server <dir> --report <file>... [--dry-run] [--max-cost <usd>]` runs the code factory on the folder's repo and writes the `CodeFactoryRun` to `runs/<id>.json`. `--dry-run` commits on the local branch and never pushes or opens a PR, so a maintainer can read the commits first.

## Technical approach

- `src/pipeline/deps.ts`, the composition root for the code factory, `createCodeFactoryDeps(folder, { env, run, fetch, clock })`:
  - `models` and `prices`: one per `MemoryAgent`, from `createModel(config, role)` and `modelPrice(config, role)`. Specialists use `coder`.
  - `git`: `createGitClient(run)`. `github`: `createGitHubClient` with `config.githubToken`.
  - `memory`: `createFileMemoryStore` on this repo's `memory/`.
  - `traces` and `history`: `createSqliteWorkHistory` on `traces.sqlite`, with `createEmbeddings(config)` when `ADAPT_MODEL_EMBEDDING` is set. Without it, `traces` is `createJsonlTraceSink` and there's no `history`.
  - `tools`: the process tool lister with `pipeline.tools.command`.
  - `adapt`: `{ settings, model, events }`, the events from the adapt report's window. `api`: `{ spec }`, the newest spec observation, when a report is a spec report.
  - `deadLetters`: `createJsonlDeadLetterSink` on `dead-letters.jsonl`. `budget`: `pipeline.budget`, then `--max-cost`.
- `--dry-run` wraps `git` so `push` does nothing, and uses a GitHub client whose `openPullRequest` returns `dry-run:<branch>` without a request. It never reads `GITHUB_TOKEN`. No change to `runCodeFactory`.
- Without `--dry-run`, exit `1` before the run when `GITHUB_TOKEN` is unset.
- Exit `1` when any work item is dead-lettered. The summary lists each outcome, the branch and the PR URL.

## Out of scope

- Choosing which findings reach the factory — phase 1's filter. The maintainer passes the report files.

## Definition of done

- [ ] Tests written first (TDD), in process with the fake model, `fake-github` and a repo fixture
- [ ] `--dry-run` on `fixtures/reports/loose-schema.json` commits one work item on a `code-factory/` branch, pushes nothing and opens no PR
- [ ] Without `--dry-run`, the fake GitHub client records one draft PR
- [ ] A dirty repo exits `1` with `DirtyWorkingTree` before any model call
- [ ] `--dry-run` succeeds without `GITHUB_TOKEN`; a real run without it exits `1`
- [ ] Typecheck, lint and the relevant tests pass
- [ ] PIPELINE CLI table updated
