# Self-Maintaining-MCP

**Self-maintaining agent interfaces for APIs.**

A team of AI agents that maintain, improve and optimise MCP servers and integrate API changes.

## The problem

AI agents are now a big part of your developer audience. On one large docs platform, [45% of requests come from AI agents](https://www.mintlify.com/blog/state-of-ai) like Claude Code and Cursor. Most APIs were still designed for humans:

- **You can't see how agents do.** Your MCP server (often generated one tool per endpoint) may work fine for humans while agents pick the wrong tool, retry, or give up, and nothing in your dashboards shows it.
- **Agents need different tools.** They succeed with a few task-shaped tools (`create_refund(order_id)`), not 40 raw endpoints, but nobody has time to design and maintain those.
- **Your changes break your customers.** When you ship an API change, your customers' code and agent setups break until someone reads the changelog.

## Why task-specific tools

Agents do better with a few tools shaped around real tasks than with one tool per endpoint: fewer calls, fewer tokens, fewer wrong choices. Anthropic's [tool-writing guidance](https://www.anthropic.com/engineering/writing-tools-for-agents) says the same. The catch is that they need upkeep every time your API changes.

## How it works

Four areas, each a library with a plan in [`plans/`](plans/OVERVIEW.md):

- **`API`** watches the API an MCP server wraps: its spec, sandbox and production probes and gateway logs. The spec agent reports what changed and which tools it breaks.
- **`MCP`** records every tool call through a usage middleware. The adapt agent reads the usage log, tool definitions, config and permissions, and reports what to fix.
- **`CODE-FACTORY`** turns both reports into one reviewed draft PR on the MCP server's repo, and learns from how people review it.
- **`PIPELINE`** runs it all from one CLI, `self-maintaining-mcp`.

A person merges every PR. See the [architecture](plans/OVERVIEW.md#architecture) and the [repo map](.claude/MAP.md).

## Status

The analysers, spec agent and code factory are built and tested on fixtures. The CLI runs `collect` and `collect-spec` today. The next epics, in the [roadmap](plans/OVERVIEW.md#roadmap), add the `adapt`, `spec`, `factory`, `pr-outcome` and `learn` commands so the whole loop runs against a real server, then a demo rehearsed with real models.

```sh
npm ci && npm run build
npx self-maintaining-mcp collect-spec --spec openapi.yaml --ref <sha> --out observations.jsonl
```
