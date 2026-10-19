# Drift-MCP (YC W26)

**Self-maintaining agent interfaces for APIs.**

A team of AI agents that measures how well AI agents succeed with your API, improves your MCP tools, and keeps your customers' integrations working when your API changes.

[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
[![Status](https://img.shields.io/badge/status-early%20development-orange.svg)](#status)

## The problem

AI agents are now a big part of your developer audience. On one large docs platform, [45% of requests come from AI agents](https://www.mintlify.com/blog/state-of-ai) like Claude Code and Cursor. Most APIs were still designed for humans:

- **You can't see how agents do.** Your MCP server (often generated one tool per endpoint) may work fine for humans while agents pick the wrong tool, retry, or give up, and nothing in your dashboards shows it.
- **Agents need different tools.** They succeed with a few task-shaped tools (`create_refund(order_id)`), not 40 raw endpoints, but nobody has time to design and maintain those.
- **Your changes break your customers.** When you ship an API change, your customers' code and agent setups break until someone reads the changelog.

## What Drift does

| | What you get |
|---|---|
| **Score** | How well Claude, GPT and Gemini complete real tasks on your API, re-run on every change and every new model release |
| **Improve** | Where agents fail and which tools are missing, from real usage, turned into pull requests that add task-specific tools, fix descriptions and trim oversized outputs |
| **Keep customers working** | When you change your API, tested fix PRs open in your customers' repos (for customers who opt in), so their integrations update instead of breaking |

Drift works on top of the MCP server you already have, whether it's generated (Speakeasy, Fern, Cloudflare Forge, Mintlify) or hand-written. It doesn't replace your generator; it tells you whether agents succeed with the result, and makes it better.

## How it works

A small team of agents, each with one job:

| Agent | Job |
|---|---|
| **Watcher** | Spots what changed: your API spec, the MCP spec, a new model release, usage patterns |
| **Tester** | Runs realistic tasks against your API on several models and scores the results against the last known-good run |
| **Tool miner** | Reads agent usage to find failing, unused and missing tools |
| **Tool designer** | Builds task-specific tools and fixes broken ones |
| **Spec upgrader** | Moves servers to new MCP spec and SDK versions |
| **Releaser** | Opens pull requests in your repo, and in your customers' repos when they opt in |

```text
 your API changes ─┐
 a new model ships ├──▶ score on Claude · GPT · Gemini ──▶ improve tools ──▶ pull requests
 agents fail ──────┘                                                         (yours, and your customers')
```

## Why task-specific tools

Agents do better with a few tools shaped around real tasks than with one tool per endpoint: fewer calls, fewer tokens, fewer wrong choices. Anthropic's [tool-writing guidance](https://www.anthropic.com/engineering/writing-tools-for-agents) says the same. The catch is that they need upkeep every time your API changes. Drift does that upkeep, and the score shows whether each change actually helped.

## You stay in control

- **Pull requests only.** Drift never deploys and never writes to your systems. Every change is reviewed and merged by a person.
- **Proven before you see it.** Each change is tested on several models and dropped if it makes results worse.
- **Customers opt in.** Fix PRs only reach repos whose owners installed Drift, and each PR says which API change it's for.
- **Metadata, not data.** Usage insight is built from tool names, outcomes and error types, not request contents.

## Running your own MCP servers?

The same engine keeps internal MCP servers in step with your schemas and APIs. See [`docs/DEMO.md`](docs/DEMO.md).

## Status

Early development. The core engine works from the CLI on an example server: triage, the maintainer agent, the cross-model eval harness and a job queue. Next up is a public scorecard: scoring existing MCP servers for well-known APIs across models.

| Doc | What's in it |
|---|---|
| [`docs/PLAN.md`](docs/PLAN.md) | Architecture: LangChain Deep Agents + OpenRouter, agents, safety gates |
| [`docs/RESEARCH.md`](docs/RESEARCH.md) | Evidence: agents as API consumers, competition, open questions |
| [`examples/`](examples/) | The demo MCP server and how to run Drift against it |

## Contributing

Real stories help most right now. **Open an issue** if:
- agents struggle with your API, or with one you depend on;
- an API change broke your integration;
- you'd like your API's MCP server scored.

## License

[Apache 2.0](LICENSE)
