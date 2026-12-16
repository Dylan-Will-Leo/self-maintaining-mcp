# Web UI

A page on localhost for people who would rather click than type. It shows each server folder's reports, runs and dead letters, and runs the CLI's commands. It is a view over the CLI, not a second product. It runs the same commands, reads the same files and shows the same summaries, so the two can't drift apart.

## Goal

- `self-maintaining-mcp ui --servers <dir>` opens a page that lists every server folder with its newest findings, runs and dead letters.
- Everything the page runs is a CLI command line, shown on the page and ready to copy. Pasted into a terminal, it does the same thing.
- A flag added to a command shows up in the page's form for that command, with no change to the web UI.
- A finding looks the same in the terminal summary and on the page: same order, same totals, same cost.
- Nothing outside the machine can reach the page, and the page never sees a key.

## Scope

- In: the `ui` command, a localhost HTTP server, pages for server folders, reports, runs and dead letters, running commands as jobs, live `factory` progress, a command registry the CLI and the web UI share.
- Out: hosting it for a team, logins, more than one user — it is a local tool, like the CLI. A hosted UI is a different security model.
- Out: a database or any state the CLI can't see — the server folder's files are the only record.
- Out: editing `adapt.yaml`, `pipeline.yaml` or reports in the page — the files stay the source of truth and are edited by hand or by the code factory.
- Out: cancelling a running command. The shell ([ticket 12](../../tickets/archive/pipeline/ticket-12-interactive-shell.md) on `epic/cli-ui`) stops one with Ctrl-C because it runs each command as a child process; a job runner could do the same.

## Design

```
 browser ──HTTP──► ui command (src/pipeline/web/) ──► command registry ──► the same commands the CLI runs
    ▲                      │                                │
    └── HTML, SSE ◄────────┴── reads servers/<server>/ ◄────┘ writes reports/, runs/, dead-letters.jsonl
```

- **The web UI is a CLI command.** `ui` is registered in `src/bin.ts` beside `adapt` and `factory`, and gets its dependencies from the same composition root. It never reads `process.env` itself.
- **One command registry.** `createCommands(deps)` in `src/pipeline/registry.ts` builds every command, with what each one needs and a description from its `defineCommand` spec: name, summary, usage, options and required flags. `bin.ts` runs a command from `process.argv`. The web UI and the shell ([ticket 12](../../tickets/archive/pipeline/ticket-12-interactive-shell.md)) run the same ones from a typed or clicked command line.
- **The page runs commands only through the registry, as argv.** A form builds `['adapt', '--server', dir, '--rules-only']` and runs it through the registry, catching the command's stdout and stderr. No route calls `runAdapt` or `runCodeFactory` directly. `test/area-boundaries.test.ts` makes `src/pipeline/web/` import only `src/pipeline/` modules and the report schemas.
- **Forms come from the command's options.** A string option is a text box, a boolean a checkbox, and a repeated one a list. `--server` is filled in from the page. The registry's parser checks the argv, so a bad form value gets the same usage error the CLI gives.
- **Files are the API.** Pages read `reports/*.json`, `runs/*.json` and `dead-letters.jsonl` through the existing schemas: `AdaptReportSchema`, `SpecReportSchema`, `DeadLetterSchema` and `parseReport`. A report written by the CLI shows up on the next page load, and one written from the page shows up in `ls`.
- **Shared summaries.** The terminal and the page render the same `FindingsSummary` view model, built once by `adaptSummary` and `specSummary` in `src/pipeline/ui/`: the one place a summary's order, totals and cost are decided. `renderFindingsSummary` writes ANSI text and `renderFindingsSummaryHtml` HTML. The page shows every finding below the summary; the terminal shows 10. A report doesn't record `--rules-only`, so the page treats one with no model call as rules only, as the terminal showed it.
- **`factory` progress comes from the same progress model** as the terminal's (`applyTrace`, [ticket 11](../../tickets/archive/pipeline/ticket-11-factory-progress.md) on `epic/cli-ui`). A job passes `progress` in its `CommandIo`; `factory` reports each state through `trackProgress` in `src/pipeline/ui/progress-tracker.ts`. The job runner sends at most one `progress` event each 100 ms, as the terminal redraws, and always the newest before `done`. Each event carries the state and `renderFactoryProgressHtml(state)`. A page opened partway gets the newest state first.
- **Pages are built on the server, as HTML from pure functions** (`renderServerPage(view) → string`), the way the terminal summaries are built. One small script adds forms and live updates. No framework and no build step; `node:http` serves it all. Chosen over a React app built with Vite: it adds no dependency and tests like the terminal renderers. Revisit if the page needs much more client state.
- **Every value is escaped by construction.** Pages are written with the `html` tagged template in `src/pipeline/web/pages/html.ts`, which escapes each value it is given.
- **Local only:**
  - It binds `127.0.0.1` and has no flag to change that.
  - Each start makes a random token, printed in the URL, and keeps it in an `HttpOnly`, `SameSite=Strict` cookie. Every request needs it.
  - It refuses a `Host` other than `127.0.0.1:<port>` or `localhost:<port>`, against DNS rebinding, and a `POST` from another `Origin` or with none.
  - It refuses a URL with a `.` or `..` segment, encoded or not, before parsing it, so `/servers/%2e%2e/` can't resolve to another path.
  - No CORS headers. A `Content-Security-Policy` of `default-src 'self'`.
- **The page never sees a secret.** It shows the model provider and model names, never a key, token or other environment value.
- **Report text is untrusted.** Findings carry model output and text from the server's repo. Every value is HTML-escaped when rendered.
- **Paths come from the listing.** A request names a server and a file. The UI resolves them inside `--servers` and refuses `..` and absolute paths.
- **Commands that leave the machine need a confirmation.** `factory` without `--dry-run` pushes and opens a PR, `revise` pushes to one, and `learn` opens a PR on this repo. The page asks the user to type the server or agent name first. `collect-spec` runs in the company's CI and isn't offered.
- **The page offers each command that takes one `--server`**: `collect`, `adapt`, `replay`, `spec`, `factory`, `revise` and `pr-outcome`. `scorecard` and `learn` work across folders and stay in the CLI for now, though the job API would run `learn` with a confirmation. A report page's "send to factory" and a dead letter's "replay" fill in the same forms; "send to factory" ticks `--dry-run`.
- **One job per server folder at a time.** `factory` changes the repo's branches and every command writes to the folder. A second job on the same folder gets `409`. Jobs live in memory, the newest 50; the files are the lasting record.

## Types

```ts
type CommandInfo = {             // from a command's defineCommand spec
  name: string;
  summary: string;               // one line, for the page and the shell's /help
  usage: string;
  options: Record<string, { type: 'string' | 'boolean'; multiple?: boolean }>;
  required: string[];
  confirm?: 'always' | { unless: string };  // pushes or opens a PR: the page confirms first. factory: { unless: 'dry-run' }
  cliOnly?: true;                // collect-spec and ui
};

type CommandIo = { stdout: (line: string) => void; stderr: (line: string) => void; terminal?: TerminalSettings; progress?: (state: FactoryProgress) => void };

type RegisteredCommand = { info: CommandInfo; parses: (argv: readonly string[]) => boolean; run: (argv: readonly string[], io: CommandIo) => Promise<number> };

type Job = {
  id: string;
  server?: string;               // the server folder's name, when the command takes --server
  argv: string[];                // ['adapt', '--server', '…', '--rules-only']
  commandLine: string;           // argv quoted for a shell, shown on the page
  status: 'running' | 'done';
  exitCode?: number;
  result?: unknown;              // the command's JSON line, parsed
  stderr: string[];
  startedAt: string;
  endedAt?: string;
};
```

## Contracts

### `ui` command
`self-maintaining-mcp ui --servers <dir> [--port <n>] [--settings <file>]` serves the web UI at `http://127.0.0.1:<port>/?token=<token>` until Ctrl-C. `--port` defaults to `4848`. `--servers` is a folder of server folders, such as `servers/` from `demo:setup`.

| | |
|---|---|
| Output | The URL on stderr. Exits `0` on Ctrl-C |
| Errors | Exits `1` when the port is taken or `--servers` holds no server folder. Exits `2` with usage on a bad flag |
| Side effects | Listens on `127.0.0.1`. Runs commands when the page asks, with the side effects of those commands |

### HTTP routes
Every route needs the token. Pages return HTML; `/api/*` returns JSON.

| Route | Returns |
|---|---|
| `GET /` | Every server folder: name, newest adapt and spec report with counts by urgency, last run, dead letters |
| `GET /servers/<name>` | One server folder: its reports, runs and dead letters, and a form for each command |
| `GET /servers/<name>/reports/<file>` | One report: summary, every finding with evidence and suggestion, skipped analysers, dead letters, cost |
| `GET /servers/<name>/runs/<id>` | One code factory run: work items, status, reasons, commits, branch, PR, cost |
| `GET /api/commands` | `CommandInfo[]` |
| `POST /api/jobs` | `{ argv: string[], confirm?: string }` → `201 Job`. `400` with the usage text for a bad flag or body, `403` for a CLI-only command, a `--server` outside `--servers` or a missing confirmation, `404` for an unknown command, `409` when the folder has a running job |
| `GET /api/jobs/<id>` | `Job` |
| `GET /api/jobs/<id>/events` | Server-sent events: `stderr` lines, `progress` for `factory`, then `done` with the `Job` |

## Steps

The web UI is epic `epic/web-ui`, branched from `main` after `epic/cli-ui` was merged into it.

1. The `ui` command and its localhost server: token, `Host` and `Origin` checks, the server folder list — [ticket 16](../../tickets/archive/pipeline/ticket-16-ui-command.md). Done.
2. Report, run and dead letter pages — [ticket 17](../../tickets/archive/pipeline/ticket-17-report-pages.md). Done.
3. The command registry, shared by `bin.ts`, the web UI and the shell — [ticket 18](../../tickets/archive/pipeline/ticket-18-command-registry.md). Done.
4. Run commands from the page as jobs — [ticket 19](../../tickets/archive/pipeline/ticket-19-run-commands.md). Done.
5. One summary for the terminal and the page — [ticket 20](../../tickets/archive/pipeline/ticket-20-shared-summaries.md). Done.
6. Live `factory` progress in the page — [ticket 21](../../tickets/archive/pipeline/ticket-21-factory-progress-page.md). Done.
7. Check the web UI end to end on the demo folder, and document it — [ticket 22](../../tickets/pipeline/ticket-22-web-ui-acceptance.md). Built: `src/pipeline/web.e2e.test.ts`, a web UI step in `DEMO.md`, and the README's screenshot. Done once the epic PR's CI passes it on Ubuntu, Windows and macOS.

## Open questions

- Cancelling a running command, for the shell and the page together — decide when ticket 12 on `epic/cli-ui` is built.
