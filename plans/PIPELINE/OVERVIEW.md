# PIPELINE

The PIPELINE area wires the other three areas into software someone can run. It loads a server folder, builds every dependency from config and the environment, and runs the collectors, spec agent, adapt agent and code factory from one CLI, `self-maintaining-mcp`. The areas stay libraries with injected dependencies. PIPELINE is the only place that reads files, the environment and the clock for them.

## Goal

- Every area entry point runs from one CLI command: `collect`, `collect-spec`, `spec`, `adapt`, `factory`, `revise`, `scorecard`, `pr-outcome` and `learn`.
- One server folder holds everything we keep about one MCP server, outside its repo. Every command reads it through one loader.
- `adapt --rules-only` and `spec` run with no network and no model.
- `factory --dry-run` commits on a local branch and never pushes or opens a PR.
- Every command exits `0` on success, `1` when its run fails, and `2` with usage on bad flags.

## Scope

- In: the CLI, the server folder and its loader, the composition root that builds real dependencies, the commands, the end-to-end check of the built binary, fixtures for all of them.
- Phase 1: one `run` command that chains the areas, filtering findings before the code factory, scheduling and packaging. See `## Steps`.
- Out: analysers, collectors, specialists and their logic — they belong to `API`, `MCP` and `CODE-FACTORY`. PIPELINE only calls their public entry points.
- Out: hosting MCP servers — the company hosts them, with `withUsage` in front.
- In, planned: a localhost web UI over the server folders, run by the `ui` command through the same commands as the CLI. See the [web UI plan](WEB-UI.md).
- Out: a hosted web UI or service — the web UI is local, for one person, like the CLI.

## Design

```
 servers/<server>/  ──► loadServerFolder ──► ServerFolder
 config/adapt.yaml  ──┘                          │
 environment ────────► loadAgentConfig ──► createDeps (composition root)
                                                 │
            ┌──────────────┬─────────────┬───────┴──────┬──────────────┐
         collect          spec         adapt         factory     pr-outcome, learn
      runCollectors   runSpecAgent    runAdapt    runCodeFactory  recordPullRequestOutcome,
                                                                  runLearningLoop
            │              │             │              │
     observations.jsonl  reports/<date>-spec.json  reports/<date>-adapt.json  runs/<id>.json
```

- **`src/bin.ts` is the composition root.** It is the only file that reads `process.env`, builds real clocks, `fetch`, git and GitHub clients, and opens files. Each command is a function in `src/pipeline/commands/` that takes its dependencies, as `collect` does today, so tests run commands in process with fakes.
- **The server folder is ours, not the server's.** It sits outside the MCP server's repo, because the adapt override and the source config belong to whoever runs the agents. The files the code factory edits (`server.yaml`, `permissions.yaml`, `tool-snapshot.yaml`, `api-bindings.yaml`, `api-snapshot.yaml`) stay in the repo, read from the checkout named in `pipeline.yaml`.
- **Tools come from the server itself.** `tools.command` in `pipeline.yaml` starts the server over stdio in the repo or worktree, and the CLI calls `tools/list` through the MCP SDK client. The same `ToolLister` serves `adapt` and the code factory's rerun.
- **Reports are files.** `adapt` and `spec` write JSON and Markdown to `reports/`. `factory` reads report files, so any report can be inspected, edited out of a run, or replayed.
- Commands never print logs to stdout. Stdout carries the command's JSON summary only, so a schedule can parse it.
- Every command reads the package's own `config/adapt.yaml`, resolved from the package root and not the working directory, unless `--settings` names another file. The packed package holds `dist`, `config`, `memory`, `templates`, `README.md`, `SECURITY.md` and `LICENSE` once added; `src/pipeline/pack.e2e.test.ts` runs it from outside the repo.

### Server folder

```
servers/<server>/
  pipeline.yaml        # Pipeline config: repo, tools command, source globs, log paths, budget
  adapt.yaml           # optional adapt settings override
  api.yaml             # optional source config, enables collect and spec
  neighbours.yaml      # optional neighbours file, enables tool-shadowing
  usage.jsonl          # usage log, written by the company's withUsage sink
  observations.jsonl   # observation log
  dead-letters.jsonl
  traces.sqlite        # work history, when ADAPT_MODEL_EMBEDDING is set
  traces.jsonl         # traces, when it isn't. factory, revise, pr-outcome and learn pick the same one (openTraceStore)
  reports/<date>-adapt.json, <date>-adapt.md, <date>-spec.json, <date>-spec.md
  runs/<id>.json       # one CodeFactoryRun per factory run
  runs/<id>-revision-<n>.json  # one Revision per revise of that run, n counting from 1
```

```yaml
# pipeline.yaml
server: orders                      # must equal server.yaml name
repo: ../../repos/orders-mcp        # local checkout, relative to this file
githubRepo: acme/orders-mcp
tools:
  command: [npx, tsx, src/stdio.ts] # run in the repo or worktree, serves MCP over stdio
source: ['src/**/*.ts']             # files the security analysers read
budget: { maxWorkItems: 10, maxReviewRounds: 3, maxCostUsd: 5 }
```

Paths in `pipeline.yaml` are relative to the file. Log, report and run paths are fixed by the layout, not configured.

## Types

```ts
type PipelineConfig = {         // pipeline.yaml, PipelineConfigSchema
  server: string;
  repo: string;                 // absolute once loaded
  githubRepo: string;           // owner/name
  tools: { command: string[] };
  source: string[];             // globs relative to repo
  budget?: Partial<RunBudget>;
};

type ServerFolder = {
  dir: string;
  pipeline: PipelineConfig;
  settings: AdaptSettings;      // config/adapt.yaml merged with adapt.yaml
  sourceConfig?: ApiSourceConfig;
  neighbours?: Neighbours;      // from neighbours.yaml
  repo: {                       // read from pipeline.repo
    config: ServerConfig;
    permissions: PermissionFile;
    toolSnapshot?: ToolSnapshot;
    bindings?: ToolBindings;
    apiSnapshot?: string;       // spec text, loaded by spec with loadSpec
  };
};

type CommandDeps = {            // what every command gets from the registry
  clock: Clock;
  readFile: (path: string) => Promise<string>;
  writeFile: (path: string, text: string) => Promise<void>;
  stdout: (line: string) => void;
  stderr: (line: string) => void;
};

type CommandIo = {              // where one run of a command writes
  stdout: (line: string) => void;
  stderr: (line: string) => void;
  terminal?: TerminalSettings;  // a web UI job passes one with no terminal; the registry's own otherwise
  progress?: (state: FactoryProgress) => void;  // factory reports each progress state, for a web UI job
};

type CommandInfo = {             // from a command's defineCommand spec
  name: string;
  summary: string;               // one line, for the CLI's usage, the shell and the web UI
  usage: string;
  options: Record<string, { type: 'string' | 'boolean'; multiple?: boolean }>;
  required: string[];
  confirm?: 'always' | { unless: string };  // factory: { unless: 'dry-run' }; revise and learn: 'always'
  cliOnly?: true;                // collect-spec and ui: never run from the web UI
};

type RegisteredCommand = {
  info: CommandInfo;
  parses: (argv: readonly string[]) => boolean;  // the flags pass the parser run uses
  run: (argv: readonly string[], io: CommandIo) => Promise<number>;
};
```

Each command adds what it needs: `env` for `loadAgentConfig`, `fetch`, `run` for git, `createModel`, `createGitHubClient` and the `ToolLister`. `RegistryDeps` in `src/pipeline/registry.ts` is all of them, apart from `stdout` and `stderr`. `src/bin.ts` builds it once from `process`, and `createCommands(deps)` builds every command from it. The CLI, the shell's catalog and the web UI all take their commands from that registry.

## Contracts

### `loadServerFolder`
Reads and validates one server folder and the config files in its repo.

| | |
|---|---|
| Input | `(dir: string, deps: { readFile; defaults: string })`, `defaults` the `config/adapt.yaml` text for `parseAdaptSettings` |
| Output | `Promise<ServerFolder>` |
| Errors | `InvalidServerFolder` — a required file is missing or fails its schema, naming the file and the zod path. `pipeline.yaml` `server` differs from `server.yaml` `name`. An `adapt.yaml` override that breaks a security rule throws as `parseAdaptSettings` does |
| Side effects | Reads files |

### CLI
`npx self-maintaining-mcp <command> [flags]`. Every command takes `--server <dir>` unless noted.

| Command | Runs | Flags | Writes | Phase |
|---|---|---|---|---|
| `collect-spec` | One `SpecObservation` from the company's CI. See [API contract](../API/OVERVIEW.md#collect-spec) | `--spec --ref --out` | `--out` | built |
| `collect` | `runCollectors` over the folder's `api.yaml`. See [API contract](../API/OVERVIEW.md#collect) | `[--gateway-log <file>]` | the observation log | built |
| `spec` | `runSpecAgent` over `api-snapshot.yaml` and the newest spec observation, by `collectedAt` | `[--changelog <file>] [--settings <file>]` | `reports/<date>-spec.{json,md}` | built |
| `adapt` | `runAdapt` over the usage log for a window, `--since` inclusive and `--until` exclusive | `[--since <iso>] [--until <iso>] [--rules-only] [--settings <file>]`. `--until` defaults to now, `--since` to `unused-tools` `confidentWindowDays` before it | `reports/<until date>-adapt.{json,md}`, dead letters | built |
| `replay` | `runAnalyserStep` for the one failed step of an adapt dead letter, over its window. Merges the findings into the report and drops the dead letter. A model dead letter needs the analyser model; a rules one never reads it | `--dead-letter <id> [--settings <file>]`. An unknown id exits `1`, and so does a step that fails again, after writing a new dead letter | `reports/<until date>-adapt-replayed.{json,md}`, built on the replayed report when one exists, else the original. A dead letter if it fails again | built |
| `factory` | `runCodeFactory` over report files, with every dependency from `createCodeFactoryDeps` in `src/pipeline/deps.ts`. First it reads `runs/<id>.json`, asks GitHub each PR's state, and skips findings already in an open PR (`in-flight`) or in one closed unmerged (`rejected`), listed under `skipped` | `--report <file>... [--dry-run] [--include-rejected] [--max-cost <usd>] [--settings <file>]`. `--dry-run` commits on the local branch, never pushes or opens a PR, and never reads `GITHUB_TOKEN`, so it skips nothing and says so in `skippedNotChecked`. `--include-rejected` works on rejected findings again | `runs/<id>.json`, a branch, a draft PR unless `--dry-run` | built |
| `revise` | `reviseRun` for one run, parsed with `CodeFactoryRunSchema`, with every dependency from `createCodeFactoryDeps`. Exits `1` when a revision was dead-lettered | `--run <runs/id.json> [--settings <file>]`. No dry run: it always needs `GITHUB_TOKEN` | commits pushed to the run's branch, replies on the PR, `runs/<id>-revision-<n>.json` | built |
| `scorecard` | `scoreAgents` over the traces of every `--server` folder, read through `openTraceStore` | `--server <dir>... [--since <iso>] [--until <iso>] [--settings <file>]`. A time that doesn't parse exits `2` | stdout only: `{ window, scores }` | built |
| `pr-outcome` | `recordPullRequestOutcome` for one run and every `runs/<id>-revision-<n>.json` beside it, parsed with `PullRequestRunSchema` and `PullRequestRevisionSchema`. Nothing while the PR is open | `--run <runs/id.json> [--settings <file>]` | outcome traces | built |
| `learn` | `runLearningLoop` for one agent, on this repo, over the traces of every `--server` folder, with the code factory's fixture check. A specialist also gets each folder's `pipeline.repo` checkout, so it can propose worked examples | `--agent <name> --repo <path> --github-repo <owner/name> [--server <dir>]... [--settings <file>]`. `--server` is optional and repeatable. An unknown `--agent` exits `2` | a `learning-loop/` branch and draft PR | built |
| `ui` | The web UI on `127.0.0.1` until Ctrl-C. See the [web UI plan](WEB-UI.md#ui-command) | `--servers <dir> [--port <n>] [--settings <file>]`, no `--server`. `--port` defaults to `4848`. A taken port or no server folder under `--servers` exits `1` | nothing itself | built |
| `run` | `collect`, `spec`, `adapt` and `factory` in order | `--since --until [--dry-run]` | all of the above | 1 |

- Model keys, prices and `GITHUB_TOKEN` come from the environment through `loadAgentConfig`. A command that needs none of them, such as `adapt --rules-only`, never reads them.
- `ADAPT_MODEL_PROVIDER` picks who answers model calls: `openrouter` (default, needs `OPENROUTER_API_KEY`) or `claude-code`, which needs no key and runs one headless `claude -p` per call on the user's Claude plan. Each call costs about 4,000 input tokens of CLI overhead before its prompt.
- `collect`, `spec`, `adapt` and `replay` have a summary for a person: findings by urgency, totals, dead letters and the report path. `factory`'s summary is its live progress: one line per work item, redrawn as each agent finishes a step, at most 10 times a second, then the totals, branch and PR. It comes from the run's traces: `factory` wraps its `TraceSink`, so the code factory doesn't change. Renderers are in `src/pipeline/ui/`. See the [CLI UI plan](CLI-UI.md).
- Every command takes `--json`. Where the summary and the JSON line go is decided by `printResult` in `src/pipeline/ui/terminal.ts`:

  | stdout is | `--json` | stdout gets | stderr gets |
  |---|---|---|---|
  | a terminal | no | the summary | errors only |
  | a terminal | yes | the JSON line | errors only |
  | a pipe or a file | either | the JSON line | the summary, if stderr is a terminal |

  So `adapt ... | jq`, `$(adapt ...)` and CI get the JSON line, and `adapt ... > out.json` still shows the summary. A script that runs in a pseudo-terminal and parses stdout, such as `expect`, needs `--json`. `collect-spec`, `pr-outcome` and `learn` have no summary and print the JSON line in every mode. Colour is off with `NO_COLOR`.
- With no command, in a terminal, the CLI opens an interactive shell (`runShell` in `src/pipeline/shell/`). It opens with a banner (`renderBanner` in `src/pipeline/ui/banner.ts`, art in `banner-art.ts`): the MCP wordmark, the version, the model provider and models or a warning that none is set, the server folder and its latest reports, and how to get help. Under 60 columns the banner is one line. Commands are typed without the program name, `--server` defaults to the shell's server folder (passed relative to the current folder when inside it, so report paths stay short), and `--report latest` picks the newest adapt and spec reports. `/server <dir>`, `/help`, `/reports` and `/exit` (or Ctrl-D) are its own commands. Tab completes commands, flags, report files and paths. History is kept in `~/.self-maintaining-mcp/history`. Each command runs as a child of the binary: its summary shows, its JSON line is hidden unless the command has no summary, and Ctrl-C stops it without closing the shell. Outside a terminal, no command prints usage and exits `2`.
- Exit codes: `0` success, `1` the run failed or a collector, analyser or work item failed, `2` usage. The JSON summary names what failed.
- Each command is built with `defineCommand({ summary, usage, options, required, confirm, cliOnly, run })` in `src/pipeline/command.ts`, and registered under its name in `createCommands` in `src/pipeline/registry.ts`. With no command, or an unknown one, the CLI prints every command with its summary. It returns `2` with usage on a missing, empty or unknown flag, and `1` with the message when `run` throws `InvalidServerFolder`, `InvalidSpec`, `InvalidBindings`, `InvalidReport`, `InvalidAdaptInput`, `InvalidAgentConfig`, `ToolListFailed`, `DirtyWorkingTree`, `DetachedHead`, `GitHubAuthFailed`, `GitHubNotFound`, `InvalidTraceLog` or `InvalidMemoryFile`. Any other error keeps its stack.

## Fixtures

```
fixtures/
  servers/orders/        # server folder for mcp/healthy + config/healthy + api/v1: pipeline.yaml, api.yaml, usage.jsonl copied from logs/healthy.jsonl by createServerFolderFixture
  servers/loose-schema/  # same, repo built from mcp/loose-schema
  servers/invalid/<case>/ # bad-pipeline, name-mismatch, security-override: one broken file each
  mcp/stdio.ts           # starts any mcp/ fixture's createServer over stdio, for tools.command
```

- Tests build the repo with `createRepoFixture` and point a copy of the server folder at it. Tests never write to `fixtures/`.
- `tools.command` runs `tsx fixtures/mcp/stdio.ts`, a fixture server, never a real one.

## Steps

Phase 0 builds the CLI, as epic `epic/pipeline-phase-0`. `factory` and `learn` need the code factory's process tool lister and fixture check from [code factory phase 3](../CODE-FACTORY/OVERVIEW.md#steps).

1. Define `PipelineConfigSchema` and `loadServerFolder` with the server folder fixtures — [ticket](../../tickets/archive/pipeline/ticket-01-server-folder.md). Done.
2. Move the commands to `src/pipeline/` and give `collect` `--server` — [ticket](../../tickets/archive/pipeline/ticket-02-command-layout.md). Done.
3. Build `adapt` — `fixtures/servers/orders` with `--rules-only` yields zero findings — [ticket](../../tickets/archive/pipeline/ticket-03-adapt-command.md). Done.
4. Build `spec` — `api/v1` against itself yields zero findings — [ticket](../../tickets/archive/pipeline/ticket-04-spec-command.md). Done.
5. Build `factory` — `--dry-run` on `reports/loose-schema.json` commits one work item and opens no PR — [ticket](../../tickets/archive/pipeline/ticket-05-factory-command.md). Done.
6. Build `pr-outcome` and `learn` — [ticket](../../tickets/archive/pipeline/ticket-06-pr-outcome-and-learn-commands.md). Done.
7. Check phase 0 end to end with the built binary — [ticket](../../tickets/archive/pipeline/ticket-07-phase-0-acceptance.md). Done: the CLI table matches what was built, `src/pipeline/bin.e2e.test.ts` runs `dist/bin.js` with only `PATH`, and `collect --config --log` is removed.
8. Answer model calls with local Claude Code when there's no OpenRouter key — `ADAPT_MODEL_PROVIDER=claude-code` runs `adapt` with no key — [ticket](../../tickets/archive/pipeline/ticket-09-claude-code-model.md). Done: 9 `haiku` calls on a copy of `orders`, no dead letters.
9. Build the demo and run it once with real models — `npm run demo:setup` gives a folder every command runs on, and the demo script in [`DEMO.md`](DEMO.md) runs without a dead letter — [ticket](../../tickets/archive/pipeline/ticket-08-demo.md). Done: rehearsed on `haiku` through `claude-code`, no dead letters, 15 model calls.
10. Phase 1, planned once phase 0 has run against a real server:
   - `run`: chain `collect`, `spec`, `adapt` and `factory` for one server.
   - Filter findings before the code factory, by urgency and confidence. A report with an override of a security analyser needs human review first.
   - Schedule `run`, `pr-outcome` and `learn`.
   - Replace the remaining demo LLM fixtures with recordings of real OpenRouter runs.
   - Publish the CLI: npm package or GitHub Action.

## Open questions

- Publish to npm, or ship a GitHub Action? `collect-spec` in the company's CI needs one. — decide with the first company.
- Does `run` replace `api-snapshot.yaml` itself once the code factory's PR merges, or does a person approve it first? — decide in phase 1.
- One server folder per server, or one folder for all servers with a `servers.yaml`? Phase 0 takes one `--server` at a time. — decide when a company has more than one server.
- Where do usage logs and observations land when the company produces them: a file we pull, a bucket, or an endpoint we host? Phase 0 reads local files. — decide with the first company.
