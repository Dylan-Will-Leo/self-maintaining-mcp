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

The analysers, spec agent and code factory are built and tested on fixtures, and the CLI runs every phase 0 command: `collect-spec`, `collect`, `spec`, `adapt`, `factory`, `pr-outcome` and `learn`. [`DEMO.md`](plans/PIPELINE/DEMO.md) runs the whole loop on a demo server, built with `npm run demo:setup`, and was rehearsed with real models. Next, in the [roadmap](plans/OVERVIEW.md#roadmap), is phase 1.

## Run it

Every command works on a **server folder**: one MCP server's settings and logs. [`fixtures/servers/orders`](fixtures/servers/orders) is an example:

| File | What it holds |
|---|---|
| `pipeline.yaml` | `server`, the path to its `repo`, `githubRepo`, the `tools` command that starts it, `source` globs and the code factory `budget` |
| `api.yaml` | where `collect` finds the API's spec, sandbox, production and gateway logs |
| `usage.jsonl` | the tool calls the usage middleware recorded, for `adapt` |
| `observations.jsonl` | what `collect` and `collect-spec` saw of the API, for `spec` |

The repo it names holds the server's code, its `server.yaml` and an `api-snapshot.yaml`. From a clone:

```sh
npm ci && npm run build
SERVER=path/to/server-folder

# Record the API: the spec from CI, then probes and gateway logs. Probe keys come from the env names in api.yaml.
node dist/bin.js collect-spec --spec openapi.yaml --ref <sha> --out $SERVER/observations.jsonl
ORDERS_SANDBOX_PROBE_KEY=... ORDERS_PROBE_KEY=... node dist/bin.js collect --server $SERVER --gateway-log access.jsonl

# Report what changed in the API, and what to fix in the server. --rules-only needs no model.
node dist/bin.js spec --server $SERVER
node dist/bin.js adapt --server $SERVER --rules-only

# Rerun one failed analyser step from dead-letters.jsonl and merge its findings into <date>-adapt-replayed.json.
node dist/bin.js replay --server $SERVER --dead-letter <id>

# Turn the reports into commits on a local branch. --dry-run never pushes or opens a PR.
ADAPT_MODEL_PROVIDER=claude-code node dist/bin.js factory --server $SERVER --report $SERVER/reports/<date>-adapt.json --dry-run
```

Or install a packed package and run it from any folder. The package isn't on npm yet:

```sh
npm ci && npm run build && npm pack          # in a clone: writes self-maintaining-mcp-<version>.tgz
npm install --global ./self-maintaining-mcp-<version>.tgz
self-maintaining-mcp adapt --server $SERVER --rules-only
```

Each command except `collect-spec` prints one JSON summary on stdout. All of them log to stderr and exits `0` when done, `1` when something failed and `2` on wrong usage.

Models come from the environment:

| Variable | For |
|---|---|
| `ADAPT_MODEL_PROVIDER` | `openrouter` (default) or `claude-code`, which runs a local `claude -p` per call on your Claude plan, with no key |
| `OPENROUTER_API_KEY` | every model call, with `openrouter` |
| `ADAPT_MODEL_ANALYSER`, `ADAPT_MODEL_CODER`, `ADAPT_MODEL_TESTER`, `ADAPT_MODEL_REVIEWER`, `ADAPT_MODEL_LEARNER` | the model for each role. With `claude-code` they default to `sonnet` |
| `ADAPT_MODEL_PRICES` | US$ per million tokens per model, as JSON, for the code factory's cost budget and the adapt report's cost |
| `ADAPT_MODEL_EMBEDDING` | the code factory's work history, `openrouter` only |
| `GITHUB_TOKEN` | `factory` without `--dry-run`, `pr-outcome` and `learn` |

`adapt` without `--rules-only` and `factory` make model calls: with `claude-code` each call counts against your Claude plan.
