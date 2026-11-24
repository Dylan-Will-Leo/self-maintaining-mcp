# `spec` command

Branch: `feature/pipeline-phase-0--spec-command`, from `epic/pipeline-phase-0`. Phase 0, ticket 4 of 8. Depends on [command layout](ticket-02-command-layout.md) and the code factory's [process tool lister](../code-factory/ticket-18-process-tool-lister.md).

## What is the problem we are trying to solve?

`collect` fills the observation log, but nothing turns it into a spec report. `runSpecAgent` only runs in tests, so a new spec in the log never reaches the code factory.

## Who is impacted?

MCP server maintainers whose API changed, and the code factory's `api-compatibility` and `api-coverage` specialists.

## What is the proposed solution?

`self-maintaining-mcp spec --server <dir> [--changelog <file>]` compares the repo's `api-snapshot.yaml` with the newest spec observation and writes the spec report as JSON and Markdown to `reports/`. `renamed-operations` confirms its pairings with the analyser model.

## Technical approach

- `src/pipeline/commands/spec.ts`:
  1. `loadServerFolder`. Exit `1` naming the file when the repo has no `api-snapshot.yaml` or `api-bindings.yaml`, or the folder no `observations.jsonl`.
  2. `loadSpec` the snapshot as `before` and the newest `SpecObservation` as `after`.
  3. List tools with the process tool lister.
  4. Build the `SpecContext` with every observation and the changelog text, then `runSpecAgent` with `phase1SpecAnalysers`.
  5. Write `reports/<date>-spec.json` and `renderSpecReport` as `.md`.
- `runSpecAgent` takes `deps.model` and `deps.deadLetters` since [API ticket 28](../archive/api/ticket-28-spec-model-step.md). This command builds them as `adapt` does: the model from `config.models.analyser` with `settings.model`, and the server folder's `dead-letters.jsonl`.
- `InvalidBindings` exits `1` with its message: the bindings name an operation or tool that no longer exists.
- Prints a JSON summary: report paths, the spec versions and finding counts.

## Definition of done

- [ ] Tests written first (TDD), in process with a fake tool lister
- [ ] `fixtures/servers/orders` with an `api/v1` spec observation yields zero findings
- [ ] With an `api/v2-removed-endpoint` observation, the report equals `fixtures/reports/api-v2-removed-endpoint.json` apart from `generatedAt`
- [ ] No spec observation, and stale bindings, each exit `1` naming the problem
- [ ] Typecheck, lint and the relevant tests pass
- [ ] PIPELINE CLI table updated
