# Run commands from the page as jobs

Branch: `feature/web-ui--run-commands`, from `epic/web-ui`. Step 4 of the [web UI plan](../../../plans/PIPELINE/WEB-UI.md). Depends on [the command registry](ticket-18-command-registry.md) and [the report pages](ticket-17-report-pages.md).

## What is the problem we are trying to solve?

The pages show what the agents found, but to act on it a person goes back to the terminal: run `adapt` again, `replay` a dead letter, or send a report to `factory`.

## Who is impacted?

Whoever runs the agents and triages their findings.

## What is the proposed solution?

The server folder page has a form for each command, drawn from the command's flags. Submitting it starts a job: the page shows the command line it runs, its output as it comes, and when it ends, its exit code and a link to the report or run it wrote. A report page has a "send to factory" button, and a dead letter has a "replay" button, which fill in the same forms.

```
  adapt  [ ] --rules-only   --since [          ]   --until [          ]    [ Run ]

  $ self-maintaining-mcp adapt --server servers/orders --rules-only      [ copy ]
  ✓ exit 0 · 4 findings · → reports/2026-12-08-adapt.json
```

`factory` without `--dry-run`, and `learn`, ask the user to type the server or agent name before they run.

## Technical approach

- `src/pipeline/web/jobs.ts`: `createJobRunner(commands, deps)`. `start(argv)` checks the command exists and isn't CLI only, runs it through the registry with an `io` that collects stdout and stderr into the `Job`, and parses the JSON line into `result`. It returns `409` when that server folder already has a running job.
- Routes: `POST /api/jobs`, `GET /api/jobs/<id>`, `GET /api/jobs/<id>/events` (server-sent events). The client script draws forms from `GET /api/commands` and fills `--server` from the page.
- Flag values are checked by the registry's parser, never by the web UI. A bad value gets `400` with the command's usage text.
- `commandLine` quotes each argument for a POSIX shell, and the page shows it. A test runs it back through the same parser and gets the same argv.
- A thrown error that isn't a known error ends the job with its message. The stack goes to the `ui` command's stderr, not to the page.
- As built, a `--server` must name a folder under `--servers` (`403` otherwise), and a refusal's status says why: `400` usage or body, `403` CLI only, outside `--servers` or unconfirmed, `404` unknown command. The confirmation is the server folder's name, or `--agent` for `learn`.
- `test/area-boundaries.test.ts` checks that `src/pipeline/web/` takes only schemas and types from API, MCP and CODE-FACTORY.
- Checked in a browser too: the built `ui` on the `demo:setup` folder ran `adapt --rules-only` from its form, and a `?command=factory&…` link filled the factory form.
- Confirmation is checked on the server, from `info.confirm`, not only in the page: `POST /api/jobs` needs `confirm: '<name>'` for those commands.

## Definition of done

- [x] Tests written first (TDD) and passing: a job runs `adapt --rules-only` on a copy of `orders` and its report appears on the server folder page
- [x] A second job on the same folder is `409`; a job on another folder runs
- [x] A bad flag is `400` with the usage text; `collect-spec` is refused
- [x] `factory` without `--dry-run` and without `confirm` is refused; with `--dry-run` it runs with no `confirm`, using the fake model
- [x] `commandLine` parses back to the same argv, for arguments with spaces and quotes
- [x] Typecheck, lint, build and the relevant tests pass
- [x] The web UI plan's routes table matches what was built
