# `adapt` command

Branch: `feature/pipeline-phase-0--adapt-command`, from `epic/pipeline-phase-0`. Phase 0, ticket 3 of 8. Depends on [command layout](../archive/pipeline/ticket-02-command-layout.md) and on the code factory's [process tool lister](../archive/code-factory/ticket-18-process-tool-lister.md).

## What is the problem we are trying to solve?

The adapt agent has 24 analysers and has never run outside a test. Nobody can point it at a server's usage log and get an adapt report.

## Who is impacted?

MCP server maintainers who want an adapt report, and the code factory, which needs report files to read.

## What is the proposed solution?

`self-maintaining-mcp adapt --server <dir> --since <iso> --until <iso> [--rules-only]` writes the adapt report as JSON and Markdown to the folder's `reports/`, and prints a JSON summary: the report paths, finding counts by urgency, skipped analysers and dead letters. `--rules-only` runs with no model and no network.

## Technical approach

- `src/pipeline/commands/adapt.ts`:
  1. `loadServerFolder`, then read `usage.jsonl` with `parseUsageLog` and keep events with `from <= ts < until`.
  2. List tools with the process tool lister in the repo checkout.
  3. Read the `source` globs from the repo with `fs.glob` as `SourceFile`s, never following a path outside the repo. `runAdapt` strips them for non-security analysers.
  4. Build `defaultAnalysers(settings)` and the analyser model with `createModel(loadAgentConfig(env), 'analyser', settings.model)`.
  5. `runAdapt`, then write `reports/<until date>-adapt.json` and `renderReport` as `.md`. Dead letters go to `dead-letters.jsonl` through `createJsonlDeadLetterSink`.
- `--rules-only` drops every `modelStep` before the run and passes a model that throws if called, so a missed path fails a test instead of calling OpenRouter. It never reads the environment.
- Exit `1` when the report has dead letters, `0` otherwise, even with findings: findings are the normal output.
- Window: `--until` defaults to the clock, `--since` to 28 days before it, the `unused-tools` `confidentWindowDays` default.

## Definition of done

- [ ] Tests written first (TDD), running the command in process with a fake tool lister and the fake model
- [ ] `fixtures/servers/orders` with `--rules-only` yields zero findings
- [ ] `fixtures/servers/loose-schema` yields the same findings as `fixtures/reports/loose-schema.json`
- [ ] A failing model step writes a dead letter and exits `1`, and the rule findings stay
- [ ] `--rules-only` succeeds with an empty environment
- [ ] Typecheck, lint and the relevant tests pass
- [ ] PIPELINE CLI table updated
