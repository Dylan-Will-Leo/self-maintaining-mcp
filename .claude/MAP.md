# Repo map

Where each part of self-maintaining-mcp lives. For what the parts do and how they connect, see [`plans/OVERVIEW.md`](../plans/OVERVIEW.md#architecture). Paths marked *planned* come from open tickets.

## Top level

| Path | Holds |
|---|---|
| `plans/` | `OVERVIEW.md` (goal, areas, architecture, roadmap, glossary) one `<AREA>/OVERVIEW.md` per area, and `OPEN-SOURCE.md` (the release checklist) |
| `tickets/<area>/` | Open tickets. `tickets/archive/<area>/` holds done ones: the log of past work |
| `src/` | Code, one folder per area, tests next to source as `<file>.test.ts` |
| `test/` | Cross-area test helpers and fakes: `fixtures.ts`, `fake-model.ts`, `fake-github.ts`, `fake-api.ts`, `fake-embeddings.ts`, `trace-fixtures.ts`, `demo-setup.ts` (the demo repo and server folder) with `demo.e2e.test.ts`, and `area-boundaries.test.ts` |
| `scripts/` | `npm run` entry points: `demo-setup.ts`, `demo-record.ts` with `demo.tape`, `rules-stale.ts`, `rules-watch.ts`, and `licences.ts`, whose logic is in `test/licences.ts`. `demo-edit/` edits the demo recording into the GIF |
| `plans/PIPELINE/DEMO.md` | The demo script and its rehearsal results |
| `docs/` | `images/`: the README's screenshots, `demo-*.png` from the demo take; `demo.gif` and `demo/`, the recorded demo and one clip per command |
| `plans/MCP/IMPROVEMENT-LOOP.md` | The improvement loop: finding feedback in, override PRs out |
| `plans/MCP/RULE-REVIEW.md` | Rule review: allow-listed sources in, stricter security rules out through the code factory |
| `fixtures/` | Dummy MCP servers, configs, API specs, usage and gateway logs, reports, LLM responses, repos and memory. See `fixtures/README.md` |
| `config/adapt.yaml` | Every tunable adapt agent value. *Planned:* `config/spec.yaml` for the spec agent |
| `memory/agents/<agent>/` | Code factory agent skills and lessons, loaded at runtime. Not `.claude/skills/` |
| `templates/github/` | Workflows a company copies into its repos: `collect-spec.yml` |
| `.claude/` | `CLAUDE.md`, this map, and the project skills in `skills/` for developers' coding assistants |
| `.github/workflows/ci.yml` | Lint, typecheck, build and tests on Ubuntu, Windows and macOS; a gitleaks scan of the new commits and the licence check |
| `.github/pull_request_template.md`, `.github/ISSUE_TEMPLATE/` | The PR template, from the `pr` skill, and the bug report and feature request templates |
| `CONTRIBUTING.md`, `SECURITY.md` | How an outside contributor works; the code factory's safeguards and how to report a vulnerability |
| `.gitleaks.toml` | gitleaks' default rules, allowing the fake fixture values |

## `src/`

| Path | Area | Start here |
|---|---|---|
| `src/bin.ts` | PIPELINE | The CLI entry point and composition root: the only file that reads `process.env` |
| `src/pipeline/` | PIPELINE | `registry.ts` (`createCommands`, `RegistryDeps`, `CommandIo`), `cli.ts` (`runCli`), `command.ts` (`defineCommand`, `CommandDeps`), `server-folder.ts` (`loadServerFolder`, `serverFolderPaths`), `pipeline-config.ts`, `source-files.ts` (`readSourceFiles`), `folder-files.ts` (report and required-file helpers), `no-model.ts`, `builders.ts` (`agentModels`, `openTraceStore`, `requireGitHubToken`), `deps.ts` (`createCodeFactoryDeps`), `dry-run.ts`, `observations.ts`, `usage-log.ts`, `commands/collect.ts`, `commands/collect-spec.ts`, `commands/adapt.ts`, `commands/spec.ts`, `commands/factory.ts`, `commands/revise.ts`, `commands/scorecard.ts`, `commands/pr-outcome.ts`, `commands/learn.ts`, `earlier-runs.ts` (`readEarlierRuns`, `skipFromEarlierRuns`), `commands/ui.ts`, `ui/progress-tracker.ts` (`trackProgress`). *Planned:* `run` |
| `src/pipeline/web/` | PIPELINE | The web UI: `server.ts` (`createWebServer`, routes), `security.ts` (token, `Host` and `Origin` checks), `server-folders.ts` (what the pages read), `node-listen.ts` (the `node:http` adapter), `pages/` (HTML from pure functions, `html.ts` escapes every value; `factory-progress-html.ts` draws the factory's progress rows). `src/pipeline/web.e2e.test.ts` checks the built `ui` on the demo folder. Its stylesheet and script are in `web/` at the package root |
| `src/shared/` | shared | `finding.ts`, `merge-findings.ts`, `model-step.ts`, `model.ts`, `agent-config.ts`, `dead-letter.ts`, `redact.ts`, `render-findings.ts`, `run-cost.ts`, `claude-code-model.ts` (`ClaudeCodeChatModel`, `createClaudeRun`) |
| `src/mcp/` | MCP | `with-usage.ts` (usage middleware), `run-adapt.ts`, `signals.ts`, `adapt-settings.ts`, `render-report.ts` |
| `src/mcp/analysers/` | MCP | One file per adapt analyser; `index.ts` builds them by phase |
| `src/mcp/prompts/` | MCP | One versioned prompt per model step, snapshots in `__snapshots__/` |
| `src/api/` | API | `run-collectors.ts`, `load-spec.ts`, `spec-delta.ts`, `run-spec-agent.ts`, `render-spec-report.ts`, `tool-bindings.ts` |
| `src/api/collectors/` | API | `spec-source`, `sandbox-probe`, `production-probe`, `gateway-logs` |
| `src/api/analysers/` | API | One file per spec analyser; `index.ts` builds the phase 1 set |
| `src/code-factory/` | CODE-FACTORY | `run-code-factory.ts`, `code-factory-run.ts` (`CodeFactoryRunSchema`), `intake.ts`, `findings-in-flight.ts` (`findingsToSkip`), `revise-run.ts` (`reviseRun`), `routing.ts`, `work-item-graph.ts`, `workspace.ts`, `tools.ts`, `rerun.ts` |
| `src/code-factory/` | CODE-FACTORY | Memory and learning: `memory-store.ts`, `trace.ts`, `work-history.ts`, `learning-loop.ts`, `scorecard.ts` (`scoreAgents`, `renderScorecard`), `fixture-check.ts`, `fixture-cases.ts`, `repo-fixture.ts`, `pull-request-outcome.ts` |
| `src/code-factory/` | CODE-FACTORY | Outside world: `git-client.ts`, `github-client.ts`, `process-tool-lister.ts`, `budget.ts`, `render-pull-request.ts` |

Each area's public API is its `index.ts`. Import another area only through it.

## Runtime files

What a run reads and writes, outside this repo.

| File | Where | Written by | Read by |
|---|---|---|---|
| `server.yaml`, `permissions.yaml`, `tool-snapshot.yaml` | MCP server repo | People, code factory PRs | adapt agent |
| `api-bindings.yaml`, `api-snapshot.yaml` | MCP server repo | People, code factory PRs | spec agent |
| `pipeline.yaml`, `adapt.yaml`, `api.yaml` | Server folder | Whoever runs the agents | CLI |
| `usage.jsonl` | Server folder | `withUsage` sink | adapt agent |
| `observations.jsonl` | Server folder | collectors, `collect-spec` | spec agent |
| `reports/`, `runs/`, `dead-letters.jsonl`, `traces.sqlite` | Server folder | CLI commands | code factory, learning loop |
