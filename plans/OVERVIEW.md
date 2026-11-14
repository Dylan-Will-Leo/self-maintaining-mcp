# Self-maintaining MCP

A team of AI agents that maintains, improves and optimises MCP servers and integrates API changes. Areas: [API](API/OVERVIEW.md), [MCP](MCP/OVERVIEW.md), [CODE-FACTORY](CODE-FACTORY/OVERVIEW.md), [PIPELINE](PIPELINE/OVERVIEW.md).

## Glossary

| Term | Meaning |
|---|---|
| Usage middleware | Layer in front of an MCP server that authenticates each caller, enforces the permission file and records usage events. `withUsage` in code |
| Usage event | One recorded tool call: who, which tool, how long, what outcome. `UsageEvent` |
| Usage log | JSONL file of usage events |
| Permission file | `permissions.yaml`: the grants that say which user may call which tools |
| Grant | One entry in the permission file: a user, its scopes and an optional expiry |
| Server config | `server.yaml`: transport, auth and rate-limit settings of one MCP server |
| API key | Secret a caller sends to the usage middleware, which resolves it to a user |
| Key ID | First 12 hex characters of the SHA-256 of an API key: tells keys apart in usage logs without revealing them. `keyId` |
| Tool snapshot | `tool-snapshot.yaml`: the last approved copy of a server's tool definitions, used to detect rug pulls |
| Adapt agent | The asynchronous agent that reviews an MCP server and reports findings. An orchestrator plus analysers |
| Orchestrator | The part of the adapt agent or spec agent that loads inputs, runs analysers and merges their findings. In the code factory, the code, not a model, that turns reports into work items, routes them to specialists, runs them in order and opens the PR |
| Analyser | One subagent of the orchestrator that checks one concern, such as `unused-tools` |
| Signals | Statistics computed once from usage events and shared by all analysers |
| Finding | One issue an analyser reports, with evidence, a suggestion and an urgency |
| Urgency | How soon a finding should be acted on: `critical`, `high`, `medium` or `low` |
| Adapt report | The output of one adapt run: all findings for one server and time window |
| Adapt settings | `config/adapt.yaml`: every tunable value of the adapt agent, such as analyser thresholds and urgencies, with a server's `adapt.yaml` override merged on top. `AdaptSettings` |
| Rug pull | A tool whose definition changes after users approved it |
| API spec | An OpenAPI 3.0 or 3.1 document describing an API an MCP server wraps. `ApiSpec` |
| Spec snapshot | `api-snapshot.yaml`: the last API spec an MCP server was updated against |
| Operation key | Method and path that identify an operation when it has no `operationId`, such as `GET /orders/{}` |
| Tool binding | One entry in `api-bindings.yaml`: an MCP tool and the operations it calls |
| Spec agent | The agent that compares the newest observations of an API with the spec snapshot and reports findings. An orchestrator plus analysers. `runSpecAgent` in code |
| Spec delta | The differences between two API specs, computed once and shared by all spec agent analysers |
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
| Learning loop | The job that turns one agent's traces into proposed lesson changes, checks them on fixture work items and opens them as a PR. `runLearningLoop` |
| Collector | A part of the API area that reads the API or its surroundings and writes observations: `spec-source`, `sandbox-probe`, `production-probe`, `gateway-logs` |
| Observation | One thing a collector saw: a spec, a probe response or an hour of gateway traffic. `Observation` |
| Observation log | JSONL file of observations, read by the spec agent |
| Probe key | The dedicated credential a company issues for our probes, exempt from billing and rate limits |
| Source config | `api.yaml`: which collectors run for one MCP server and where they read from |
| Collector | A part of the API area that reads the API or its surroundings and writes observations: `spec-source`, `sandbox-probe`, `production-probe`, `gateway-logs` |
| Observation | One thing a collector saw: a spec, a probe response or an hour of gateway traffic. `Observation` |
| Observation log | JSONL file of observations, read by the spec agent |
| Probe key | The dedicated credential a company issues for our probes, exempt from billing and rate limits |
| Source config | `api.yaml`: which collectors run for one MCP server and where they read from |
