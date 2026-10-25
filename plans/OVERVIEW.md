# Self-maintaining MCP

A team of AI agents that maintains, improves and optimises MCP servers and integrates API changes. Areas: [API](API/OVERVIEW.md), [MCP](MCP/OVERVIEW.md), [PIPELINE](PIPELINE/OVERVIEW.md).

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
| Tool snapshot | `tool-snapshot.yaml`: the last approved copy of a server's tool definitions, used to detect rug pulls |
| Adapt agent | The asynchronous agent that reviews an MCP server and reports findings. An orchestrator plus analysers |
| Orchestrator | The part of the adapt agent or spec agent that loads inputs, runs analysers and merges their findings |
| Analyser | One subagent of the orchestrator that checks one concern, such as `unused-tools` |
| Signals | Statistics computed once from usage events and shared by all analysers |
| Finding | One issue an analyser reports, with evidence, a suggestion and an urgency |
| Urgency | How soon a finding should be acted on: `critical`, `high`, `medium` or `low` |
| Adapt report | The output of one adapt run: all findings for one server and time window |
| Rug pull | A tool whose definition changes after users approved it |
| API spec | An OpenAPI 3.0 or 3.1 document describing an API an MCP server wraps. `ApiSpec` |
| Spec snapshot | `api-snapshot.yaml`: the last API spec an MCP server was updated against |
| Operation key | Method and path that identify an operation when it has no `operationId`, such as `GET /orders/{}` |
| Tool binding | One entry in `api-bindings.yaml`: an MCP tool and the operations it calls |
| Spec agent | The agent that compares the newest observations of an API with the spec snapshot and reports findings. An orchestrator plus analysers. `runSpecAgent` in code |
| Spec delta | The differences between two API specs, computed once and shared by all spec agent analysers |
| Spec report | The output of one spec agent run: all findings for one MCP server |
| Dead letter | A failed rules or model step of one analyser, kept with its reason, and for a model step its attempts and redacted output, so it can be inspected and rerun. `DeadLetter`, written to a `DeadLetterSink` |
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
