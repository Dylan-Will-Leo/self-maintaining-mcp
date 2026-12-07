# Repo map

Where each part of self-maintaining-mcp lives. For what the parts do and how they connect, see [`plans/OVERVIEW.md`](../plans/OVERVIEW.md#architecture). Paths marked *planned* come from open tickets.

## Top level

| Path | Holds |
|---|---|
| `plans/` | `OVERVIEW.md` (goal, areas, architecture, roadmap, glossary) and one `<AREA>/OVERVIEW.md` per area |
| `tickets/<area>/` | Open tickets. `tickets/archive/<area>/` holds done ones: the log of past work |
| `src/` | Code, one folder per area, tests next to source as `<file>.test.ts` |
| `test/` | Cross-area test helpers and fakes: `fixtures.ts`, `fake-model.ts`, `fake-github.ts`, `fake-api.ts`, `fake-embeddings.ts`, and `area-boundaries.test.ts` |
| `fixtures/` | Dummy MCP servers, configs, API specs, usage and gateway logs, reports, LLM responses, repos and memory. See `fixtures/README.md` |
| `config/adapt.yaml` | Every tunable adapt agent value |
| `config/spec.yaml` | Every tunable spec agent value |
| `memory/agents/<agent>/` | Code factory agent skills and lessons, loaded at runtime. Not `.claude/skills/` |
| `templates/github/` | Workflows a company copies into its repos: `collect-spec.yml` |
| `.claude/` | `CLAUDE.md`, this map, and the project skills in `skills/` for developers' coding assistants |
| `.github/workflows/ci.yml` | Lint, typecheck, build and tests on Ubuntu, Windows and macOS |

## `src/`

| Path | Area | Start here |
|---|---|---|
| `src/bin.ts` | PIPELINE | The CLI entry point and composition root: the only file that reads `process.env` |
| `src/cli.ts` | PIPELINE | `runCli`, command dispatch. *Planned:* moves to `src/pipeline/cli.ts` |
| `src/pipeline/` | PIPELINE | *Planned:* `server-folder.ts`, `deps.ts`, `commands/<command>.ts` |
| `src/shared/` | shared | `finding.ts`, `merge-findings.ts`, `model-step.ts`, `analyser-prompt.ts`, `model.ts`, `agent-config.ts`, `dead-letter.ts`, `redact.ts`, `render-findings.ts` |
| `src/mcp/` | MCP | `with-usage.ts` (usage middleware), `run-adapt.ts`, `signals.ts`, `adapt-settings.ts`, `render-report.ts` |
| `src/mcp/analysers/` | MCP | One file per adapt analyser; `index.ts` builds them by phase |
| `src/mcp/prompts/` | MCP | One versioned prompt per model step, snapshots in `__snapshots__/` |
| `src/api/prompts/` | API | One versioned prompt per spec model step, snapshots in `__snapshots__/` |
| `src/api/` | API | `run-collectors.ts`, `load-spec.ts`, `spec-delta.ts`, `observation-signals.ts`, `run-spec-agent.ts`, `render-spec-report.ts`, `tool-bindings.ts` |
| `src/api/collectors/` | API | `spec-source`, `sandbox-probe`, `production-probe`, `gateway-logs` |
| `src/api/analysers/` | API | One file per spec analyser; `index.ts` builds the phase 1 set |
| `src/api/cli/` | API | `collect` and `collect-spec`. *Planned:* move to `src/pipeline/commands/` |
| `src/code-factory/` | CODE-FACTORY | `run-code-factory.ts`, `intake.ts`, `routing.ts`, `work-item-graph.ts`, `workspace.ts`, `tools.ts`, `rerun.ts` |
| `src/code-factory/` | CODE-FACTORY | Memory and learning: `memory-store.ts`, `trace.ts`, `work-history.ts`, `learning-loop.ts`, `pull-request-outcome.ts` |
| `src/code-factory/` | CODE-FACTORY | Outside world: `git-client.ts`, `github-client.ts`, `budget.ts`, `render-pull-request.ts` |

Each area's public API is its `index.ts`. Import another area only through it.

## Runtime files

What a run reads and writes, outside this repo.

| File | Where | Written by | Read by |
|---|---|---|---|
| `server.yaml`, `permissions.yaml`, `tool-snapshot.yaml` | MCP server repo | People, code factory PRs | adapt agent |
| `api-bindings.yaml`, `api-snapshot.yaml` | MCP server repo | People, code factory PRs | spec agent |
| `pipeline.yaml`, `adapt.yaml`, `api.yaml` | Server folder (*planned*) | Whoever runs the agents | CLI |
| `usage.jsonl` | Server folder | `withUsage` sink | adapt agent |
| `observations.jsonl` | Server folder | collectors, `collect-spec` | spec agent |
| `reports/`, `runs/`, `dead-letters.jsonl`, `traces.sqlite` | Server folder | CLI commands | code factory, learning loop |
