# Self-maintaining MCP

A team of AI agents that maintains, improves and optimises MCP servers and integrates API changes. Four areas: two watch, one fixes, one runs them.

## Goal

- Every change to an API, and every problem in how agents use its MCP server, becomes a finding with evidence, a suggestion and an urgency.
- Findings become one reviewed PR on the MCP server's repo, which a person merges.
- The agents get better from their traces and PR feedback, through changes a person approves.
- Anyone can run all of it from one CLI against a server folder.

## Areas

| Area | Owns | Entry points | Plan | Status |
|---|---|---|---|---|
| `API` | Collectors, observation log, spec agent, spec report | `runCollectors`, `runSpecAgent` | [API](API/OVERVIEW.md) | Phases 0 and 1 built. Phase 2 ticketed |
| `MCP` | Usage middleware, adapt agent, adapt report | `withUsage`, `runAdapt` | [MCP](MCP/OVERVIEW.md) | Phases 0 to 4 built. Phase 5 ticketed |
| `CODE-FACTORY` | Work items, specialists, tester, reviewer, traces, memory, learning loop | `runCodeFactory`, `runLearningLoop`, `recordPullRequestOutcome` | [CODE-FACTORY](CODE-FACTORY/OVERVIEW.md) | Phases 0 to 2 built. Phase 3 ticketed |
| `PIPELINE` | Server folder, CLI, composition root, scheduling | `self-maintaining-mcp` | [PIPELINE](PIPELINE/OVERVIEW.md) | Phase 0 ticketed |

## Architecture

```
 company API ──► API collectors ──► observation log ──► spec agent ──► spec report ──┐
                                                                                     ├──► code factory ──► draft PR on the
 agents ──► withUsage ──► MCP server                                                 │    (orchestrator,     MCP server repo
               └──► usage log ──► adapt agent ──► adapt report ──────────────────────┘     specialists,          │
                                                                                           tester, reviewer)     │ merged or closed
                                                                                                │                ▼
                                                     memory/ ◄── learning loop PR ◄── traces ◄──┴──── PR outcome
 PIPELINE: one CLI loads the server folder, builds every dependency and runs each step above
```

- **Areas are libraries.** Each takes its dependencies (config, clock, model, file and network access) as arguments and never reads `process.env`. PIPELINE is the only area that builds real dependencies, in `src/bin.ts`.
- **Areas import each other only through `src/<area>/index.ts`.** `src/shared/` holds what `API`, `MCP` and `CODE-FACTORY` share: findings, merge, the model step, dead letters and the model factory. `PIPELINE` may import every area; no area imports `PIPELINE`. `test/area-boundaries.test.ts` enforces it.
- **Reports are the contract between watching and fixing.** `API` and `MCP` emit the same `Finding`; the code factory parses either report and never trusts it.
- **Nothing merges without a person:** code factory PRs, learning loop PRs and proposed overrides.
- All models go through OpenRouter, built only by `createModel` and `createEmbeddings`. The one exception: with `ADAPT_MODEL_PROVIDER=claude-code`, `createModel` answers each call with a headless `claude -p` session on this machine, for runs without an OpenRouter key.

See [`.claude/MAP.md`](../.claude/MAP.md) for where each part lives in the repo.

## Roadmap

The next six epics. Each runs as in `## Git` in `.claude/CLAUDE.md`. PIPELINE phase 0 comes first, since it makes the rest runnable; code factory tickets 18 and 19 land with it.

| Epic | Delivers | Tickets |
|---|---|---|
| `epic/pipeline-phase-0` | The CLI: `adapt`, `spec`, `factory`, `pr-outcome`, `learn` over a server folder, and a demo rehearsed with real models | [`tickets/pipeline/`](../tickets/pipeline/) 01 to 08 |
| `epic/code-factory-phase-3` | Runs on real repos, cost per run, worked examples, skill edits and server memory from the learning loop | [`tickets/archive/code-factory/`](../tickets/archive/code-factory/) 18 to 24 |
| `epic/api-phase-2` | `config/spec.yaml`, model steps, observation signals, `spec-drift`, `deprecation-headers`, `undocumented-operations`, `changelog-review` | [`tickets/archive/api/`](../tickets/archive/api/) 27 to 35 |
| `epic/adapt-phase-5` | Session auth, `tool-shadowing`, cost, dead letter replay, rule provenance, improvement loop and rule review plans, MCP spec watch, model step urgency check | [`tickets/mcp/`](../tickets/mcp/) 43 to 50, and 65 |
| `epic/open-source` | Done: what the repo needed before going public. See [`OPEN-SOURCE.md`](OPEN-SOURCE.md) | [`tickets/archive/open-source/`](../tickets/archive/open-source/) 01 to 08 |
| `epic/cli-ui` | Terminal summaries, live `factory` progress, an interactive shell with its own banner, and a recorded demo for the README. See [`CLI-UI.md`](PIPELINE/CLI-UI.md) | [`tickets/archive/pipeline/`](../tickets/archive/pipeline/) 10 to 15 |

## Glossary

| Term | Meaning |
|---|---|
| Usage middleware | Layer in front of an MCP server that authenticates each caller, enforces the permission file and records usage events. `withUsage` in code |
| Usage event | One recorded tool call: who, which tool, how long, what outcome. `UsageEvent` |
| Usage log | JSONL file of usage events |
| Permission file | `permissions.yaml`: the grants that say which user may call which tools |
| Grant | One entry in the permission file: a user, its scopes and an optional expiry |
| Server config | `server.yaml`: transport, auth and rate-limit settings of one MCP server |
| Neighbours file | `neighbours.yaml` in a server folder: the other MCP servers its clients commonly load beside it, with their tool names. `Neighbours` |
| API key | Secret a caller sends to the usage middleware, which resolves it to a user |
| Key ID | First 12 hex characters of the SHA-256 of an API key: tells keys apart in usage logs without revealing them. `keyId` |
| Tool snapshot | `tool-snapshot.yaml`: the last approved copy of a server's tool definitions, used to detect rug pulls |
| Adapt agent | The asynchronous agent that reviews an MCP server and reports findings. An orchestrator plus analysers |
| Orchestrator | The part of the adapt agent or spec agent that loads inputs, runs analysers and merges their findings. In the code factory, the code, not a model, that turns reports into work items, routes them to specialists, runs them in order and opens the PR |
| Analyser | One subagent of the orchestrator that checks one concern, such as `unused-tools` |
| Signals | Statistics computed once from usage events and shared by all analysers |
| Finding | One issue an analyser reports, with evidence, a suggestion and an urgency |
| Finding feedback | A maintainer's or `pr-outcome`'s verdict on one finding: `fixed`, `wont-fix` or `false-positive`, one per line of `feedback.jsonl` in the server folder. `FindingFeedback` |
| Urgency | How soon a finding should be acted on: `critical`, `high`, `medium` or `low` |
| Adapt report | The output of one adapt run: all findings for one server and time window |
| Adapt settings | `config/adapt.yaml`: every tunable value of the adapt agent, such as analyser thresholds and urgencies, with a server's `adapt.yaml` override merged on top. `AdaptSettings` |
| Spec settings | `config/spec.yaml`: every tunable value of the spec agent, such as analyser thresholds and confidences. No server override. `SpecSettings` |
| Rug pull | A tool whose definition changes after users approved it |
| API spec | An OpenAPI 3.0 or 3.1 document describing an API an MCP server wraps. `ApiSpec` |
| Spec snapshot | `api-snapshot.yaml`: the last API spec an MCP server was updated against |
| Operation key | Method and path that identify an operation when it has no `operationId`, such as `GET /orders/{}` |
| Tool binding | One entry in `api-bindings.yaml`: an MCP tool and the operations it calls |
| Spec agent | The agent that compares the newest observations of an API with the spec snapshot and reports findings. An orchestrator plus analysers. `runSpecAgent` in code |
| Spec delta | The differences between two API specs, computed once and shared by all spec agent analysers |
| Observation signals | The newest probe and traffic observations compared with the newest API spec, computed once and shared by all spec agent analysers. `ObservationSignals` |
| Spec report | The output of one spec agent run: all findings for one MCP server |
| Dead letter | A failed rules or model step of one analyser, kept with its reason, and for a model step its attempts and redacted output, so it can be inspected and rerun. In the code factory, a failed work item, with the agent and step that failed. `DeadLetter`, written to a `DeadLetterSink` |
| Code factory | The team of agents that turns adapt reports and spec reports into one reviewed PR on an MCP server's repo: specialists, tester and reviewer, run by the orchestrator. `runCodeFactory` in code |
| Handoff | A specialist's request, once its work item is committed, for another specialist to change a target. The orchestrator queues it as a follow-up work item. `Handoff` |
| Work item | Related findings on one target, routed to one specialist and committed as one commit. `WorkItem` |
| Specialist | A coding agent that fixes the findings of one analyser family, such as `tool-design` |
| Agent skill | A versioned Markdown file in `memory/agents/<agent>/` that tells a code factory agent how to do its job, or how to fix one analyser's findings. Not a `.claude/skills/` skill |
| Lesson | A short rule an agent learned from traces and PR feedback, kept in `memory/agents/<agent>/lessons.md` with the traces it came from. `Lesson` |
| Server memory | What the code factory knows about one MCP server's repo, in `memory/servers/<server>/`, listed in its `INDEX.md` |
| Trace | One recorded agent step in a code factory run: versions, tool calls, results and, later, the PR outcome. `Trace` |
| Work history | The database of a code factory's traces and past work items, searched by similarity so a specialist sees how similar findings went before. `WorkHistory` |
| Worked example | A change people merged with no comments, kept in `memory/agents/<specialist>/examples/<analyser>.md` and loaded with that analyser's work items. `ExampleFile` |
| Learning loop | The job that turns one agent's traces into proposed lesson changes, checks them on fixture work items and opens them as a PR. `runLearningLoop` |
| Revision | A follow-up commit the code factory makes on its own open PR, from a review comment by someone who can merge. `reviseRun`, the `revise` command |
| Agent scorecard | One row per code factory agent, skill version and lessons version: work items, committed, merged, review rounds and cost per committed work item, from traces. `scoreAgents` |
| Collector | A part of the API area that reads the API or its surroundings and writes observations: `spec-source`, `sandbox-probe`, `production-probe`, `gateway-logs` |
| Observation | One thing a collector saw: a spec, a probe response or an hour of gateway traffic. `Observation` |
| Observation log | JSONL file of observations, read by the spec agent |
| Probe key | The dedicated credential a company issues for our probes, exempt from billing and rate limits |
| Source config | `api.yaml`: which collectors run for one MCP server and where they read from |
| Server folder | `servers/<server>/`: everything we keep about one MCP server outside its repo: pipeline config, adapt settings override, source config, logs, reports and runs. `ServerFolder`, read by `loadServerFolder` |
| Pipeline config | `pipeline.yaml` in a server folder: the server's repo checkout, GitHub repo, tools command, source globs and run budget. `PipelineConfig` |
| CLI | `self-maintaining-mcp`, the one command line entry point to every area, built in `src/bin.ts` from commands in `src/pipeline/commands/` |
| Command registry | Every CLI command, built once with its dependencies and a description of its flags, so the CLI, the web UI and the shell run the same commands. `createCommands` |
| Web UI | `self-maintaining-mcp ui`: a page on localhost that shows server folders, reports and runs, and runs CLI commands from the command registry. See [`WEB-UI.md`](PIPELINE/WEB-UI.md) |
| Job | One command run started from the web UI, with its command line, output and exit code. Kept in memory; the files it writes are the record. `Job` |
