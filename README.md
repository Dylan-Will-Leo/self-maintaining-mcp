# Self-Maintaining-MCP

[![CI](https://github.com/Dylan-Will-Leo/self-maintaining-mcp/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Dylan-Will-Leo/self-maintaining-mcp/actions/workflows/ci.yml)
[![Version 0.1.0](https://img.shields.io/badge/version-0.1.0-blue)](package.json)
[![Node ≥ 24](https://img.shields.io/badge/node-%E2%89%A5%2024-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![MCP](https://img.shields.io/badge/MCP-servers-6E56CF)](https://modelcontextprotocol.io)

![The shell opens on the demo server, and spec finds that the API now requires a reason that create_refund doesn't send](docs/images/demo-spec.png)

![adapt --rules-only finds a tool that changed since it was approved, two unused grants and a loose schema](docs/images/demo-adapt.png)

![factory fixes create_refund after one review round and list_orders, and leaves the two unused grants for a person](docs/images/demo-factory.png)

**Self-maintaining agent interfaces for APIs.**

A team of AI agents that maintain, improve and optimise MCP servers and integrate API changes. It watches how agents use your MCP server and what changes in the API behind it, reports what to fix, and writes the fixes as a draft PR for a person to review.

> **Status: early (phase 0).** Every command works and is tested on fixtures and a demo server, rehearsed with real models. It isn't on npm yet: install it from a clone. The licence is still being decided. On Windows, the code factory's checks run about twice as slowly ([#154](https://github.com/Dylan-Will-Leo/self-maintaining-mcp/issues/154)).

## Why

AI agents are now a big part of your developer audience. On one large docs platform, [45% of requests come from AI agents](https://www.mintlify.com/blog/state-of-ai) like Claude Code and Cursor. Most APIs were still designed for humans:

- **You can't see how agents do.** Your MCP server, often generated one tool per endpoint, may work fine for humans while agents pick the wrong tool, retry, or give up, and nothing in your dashboards shows it.
- **Agents need different tools.** They do better with a few task-shaped tools (`create_refund(order_id)`) than 40 raw endpoints: fewer calls, fewer tokens, fewer wrong choices. Anthropic's [tool-writing guidance](https://www.anthropic.com/engineering/writing-tools-for-agents) says the same. But those tools need upkeep every time the API changes.
- **Your changes break your customers.** When you ship an API change, your customers' code and agent setups break until someone reads the changelog.

## How it works

Four areas, each a library with a plan in [`plans/`](plans/OVERVIEW.md):

- **`API`** watches the API an MCP server wraps: its spec, sandbox and production probes, and gateway logs. The spec agent reports what changed and which tools it breaks.
- **`MCP`** records every tool call through a usage middleware. The adapt agent reads the usage log, tool definitions, config and permissions, and reports what to fix.
- **`CODE-FACTORY`** turns both reports into one reviewed draft PR on the MCP server's repo, and learns from how people review it.
- **`PIPELINE`** runs it all from one CLI, `self-maintaining-mcp`.

A person merges every PR. See the [architecture](plans/OVERVIEW.md#architecture) and the [repo map](.claude/MAP.md).

## Install

You need Node 24 or later, npm and git. For the commands that call a model, you also need an [OpenRouter](https://openrouter.ai) key or [Claude Code](https://claude.com/claude-code): see [Models and keys](#models-and-keys).

From a clone:

```sh
git clone https://github.com/Dylan-Will-Leo/self-maintaining-mcp.git
cd self-maintaining-mcp
npm ci && npm run build
node dist/bin.js            # prints the usage and the list of commands
```

To run it from any folder as `self-maintaining-mcp`, install a packed copy:

```sh
npm pack                    # writes self-maintaining-mcp-<version>.tgz
npm install --global ./self-maintaining-mcp-<version>.tgz
self-maintaining-mcp
```

The examples below use `node dist/bin.js` from the clone. With the global install, write `self-maintaining-mcp` instead.

## Try it: the demo

The demo runs the whole loop on a small `orders` MCP server: its API changes, the CLI reports what breaks and what to fix, and the code factory writes the fixes as commits. From the clone:

```sh
npm run demo:setup -- --out ~/demo     # an orders server repo and its server folder
SERVER=~/demo/servers/orders

# No model needed for these three
node dist/bin.js collect-spec --spec fixtures/api/v2-required-field/openapi.yaml --ref demo-v2 --out $SERVER/observations.jsonl
node dist/bin.js spec --server $SERVER
node dist/bin.js adapt --server $SERVER --rules-only
```

`spec` reports that `create_refund` doesn't send the newly required `reason`, and `adapt` reports a tool changed since it was approved, unused grants and a loose tool schema. The reports are in `$SERVER/reports/`.

To let the agents fix them, set up a model (see [Models and keys](#models-and-keys)), then:

```sh
node dist/bin.js factory --server $SERVER --report $SERVER/reports/<date>-spec.json --report $SERVER/reports/<date>-adapt.json --dry-run --max-cost 1
git -C ~/demo/repos/orders-mcp log -p main..code-factory/orders-<date>
```

Or run the same commands from the interactive shell. With no command, in a terminal, `node dist/bin.js` opens it:

```
❯ /server ~/demo/servers/orders
❯ adapt --rules-only
❯ factory --report latest --dry-run --max-cost 1
```

In the shell, `--server` defaults to the folder set with `/server`, `--report latest` picks the newest reports, and Tab completes commands, flags and paths. `/help` lists everything.

`--dry-run` commits on a local branch and never pushes or opens a PR. [`DEMO.md`](plans/PIPELINE/DEMO.md) has the full script, what to expect at each step, and what to do when a step fails.

## Use it on your own server

Every command works on a **server folder**: one MCP server's settings and logs, kept outside the server's repo. [`fixtures/servers/orders`](fixtures/servers/orders) is an example.

| In the server folder | What it holds |
|---|---|
| `pipeline.yaml` | `server`, the path to its `repo`, `githubRepo`, the `tools` command that starts it, `source` globs and the code factory `budget` |
| `api.yaml` | where `collect` finds the API's spec, sandbox, production and gateway logs |
| `usage.jsonl` | the tool calls the usage middleware recorded, for `adapt` |
| `observations.jsonl` | what `collect` and `collect-spec` saw of the API, for `spec` |
| `adapt.yaml` | optional: overrides of [`config/adapt.yaml`](config/adapt.yaml) for this server |

The server's own repo holds the files the code factory edits. Examples are in [`fixtures/config/healthy`](fixtures/config/healthy) and [`fixtures/api/v1`](fixtures/api/v1).

| In the server's repo | What it holds |
|---|---|
| `server.yaml` | the server's name, transport, auth and rate limit |
| `permissions.yaml` | which keys may call which tools |
| `tool-snapshot.yaml` | the tool definitions a person approved |
| `api-snapshot.yaml` | the API spec the server was last updated against |
| `api-bindings.yaml` | which API operations each tool calls |

Then run the commands:

| Command | What it does | Model | `GITHUB_TOKEN` |
|---|---|---|---|
| `collect-spec --spec <path> --ref <sha> --out <observations.jsonl>` | Records a version of the API spec, as your API's CI would on each release | no | no |
| `collect --server <dir> [--gateway-log <file>]` | Probes the API and reads gateway logs. Probe keys come from the env names in `api.yaml` | no | no |
| `spec --server <dir>` | Reports what changed in the API and which tools it breaks | no | no |
| `adapt --server <dir> [--rules-only]` | Reports what to fix in the server, from the usage log, tools, config and permissions | unless `--rules-only` | no |
| `replay --server <dir> --dead-letter <id>` | Reruns one failed analyser step and merges its findings into the report | if the step did | no |
| `factory --server <dir> --report <file>... [--dry-run]` | Fixes the reports' findings as commits, and opens a draft PR | yes | unless `--dry-run` |
| `pr-outcome --server <dir> --run <runs/id.json>` | Records whether a factory PR was merged, so the agents can learn from it | no | yes |
| `learn --agent <name> --repo <path> --github-repo <owner/name>` | Proposes changes to an agent's memory from past runs, as a draft PR | yes | yes |

Run a command with no options to see all of them. Each command except `collect-spec` prints one JSON summary on stdout and logs to stderr. They exit `0` when done, `1` when something failed and `2` on wrong usage. [`plans/PIPELINE/OVERVIEW.md`](plans/PIPELINE/OVERVIEW.md#cli) has the details.

Not ready for outside users yet:

- **Recording usage** needs the `withUsage` middleware in front of your MCP server, which the package doesn't export yet. See [`src/mcp/with-usage.ts`](src/mcp/with-usage.ts).
- **[`templates/github/collect-spec.yml`](templates/github/collect-spec.yml)** records your spec on each release, but runs `npx self-maintaining-mcp`, which needs the package on npm.

## Models and keys

Models are set through environment variables. With no OpenRouter key, each model call can run a local `claude -p` on your Claude plan instead.

| Variable | For |
|---|---|
| `ADAPT_MODEL_PROVIDER` | `openrouter` (the default) or `claude-code` |
| `OPENROUTER_API_KEY` | every model call, with `openrouter` |
| `ADAPT_MODEL_ANALYSER`, `ADAPT_MODEL_CODER`, `ADAPT_MODEL_TESTER`, `ADAPT_MODEL_REVIEWER`, `ADAPT_MODEL_LEARNER` | the model for each role: an OpenRouter model id, or `haiku`, `sonnet` or `opus` with `claude-code`, where they default to `sonnet` |
| `ADAPT_MODEL_PRICES` | US$ per million tokens per model, as JSON, so `--max-cost` can stop a run and reports show cost |
| `ADAPT_MODEL_EMBEDDING` | the code factory's work history, with `openrouter` only |
| `GITHUB_TOKEN` | opening PRs: `factory` without `--dry-run`, `pr-outcome` and `learn` |

You pay for every model call: with `claude-code`, each call counts against your Claude plan. `factory` stops at `--max-cost`. Model-written code runs on your machine during `factory`: read [`SECURITY.md`](SECURITY.md) for what is and isn't contained.

## Fork and contribute

1. Fork the repo on GitHub, then clone your fork and install:

   ```sh
   git clone https://github.com/<you>/self-maintaining-mcp.git
   cd self-maintaining-mcp
   npm ci
   ```

2. Check that everything passes. Tests use fixtures and fakes, never the network or a real model, so they need no keys:

   ```sh
   npm run lint && npm run typecheck && npm run build && npm test
   ```

   `npx vitest run src/mcp` runs one area's tests. A full run takes several minutes.

3. Find your way around: [`plans/OVERVIEW.md`](plans/OVERVIEW.md) has the goal, architecture, roadmap and glossary, and [`.claude/MAP.md`](.claude/MAP.md) says where each part lives. Open work is in [`tickets/`](tickets/).

4. Work one ticket per branch: write the failing test first, against [`fixtures/`](fixtures/README.md), then the code. Open a PR into `main`. CI runs lint, typecheck, build and tests on Ubuntu, Windows and macOS, plus a secret scan and a licence check. [`.claude/CLAUDE.md`](.claude/CLAUDE.md) has the full workflow and the rules that must not slip.

Report a vulnerability privately, as [`SECURITY.md`](SECURITY.md) says, not in a public issue.
