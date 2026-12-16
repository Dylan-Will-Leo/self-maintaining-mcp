# The `ui` command and its localhost server

Branch: `feature/web-ui--ui-command`, from `epic/web-ui`. Step 1 of the [web UI plan](../../../plans/PIPELINE/WEB-UI.md).

## What is the problem we are trying to solve?

The only way to see what the agents found is to run a command and open a Markdown report, one server folder at a time. Someone who doesn't live in a terminal, or who wants to see every server at once, has no way in.

## Who is impacted?

Whoever runs the agents on one or more MCP servers, and anyone they show the results to on their machine.

## What is the proposed solution?

`self-maintaining-mcp ui --servers <dir>` starts a page on localhost and prints its URL. The first page lists every server folder under `<dir>`: its name, the newest adapt and spec report with counts by urgency, the last code factory run and the number of dead letters. Ctrl-C stops it.

```
$ self-maintaining-mcp ui --servers servers
  web UI · 2 server folders
  → http://127.0.0.1:4848/?token=3f9c…
```

## Technical approach

- `src/pipeline/commands/ui.ts`, built with `defineCommand` and registered in `src/bin.ts`. `UiDeps` adds `listen`, a thin wrapper over `node:http` that `bin.ts` builds, so tests start the server on port `0` and call it with `fetch`.
- `src/pipeline/web/server.ts`: `createWebServer(deps) → (request) → response`, pure routing over a small request and response type, so routes test without a socket.
- Security, as in the plan's design:
  - Binds `127.0.0.1` only.
  - A token from `crypto.randomBytes(32)`, made in `bin.ts` and passed in. Kept in an `HttpOnly`, `SameSite=Strict` cookie after the first visit.
  - `403` when the `Host` isn't `127.0.0.1:<port>` or `localhost:<port>`, when a `POST` has another `Origin`, or when the token is missing or wrong.
  - `Content-Security-Policy: default-src 'self'`. No CORS headers.
- `GET /` reads each subfolder of `--servers` with `loadServerFolder`. A folder that fails to load is listed with its error, not hidden. Newest reports come from `reports/*.json` by date, parsed with `AdaptReportSchema` and `SpecReportSchema`.
- Pages are HTML from pure functions in `src/pipeline/web/pages/`, with one `escapeHtml` used for every value. Static files (one stylesheet, one script) live in `web/` at the package root, resolved like `DEFAULT_SETTINGS_PATH`, and are added to the package's `files`.
- `UiDeps` also takes `listFiles` (names, folders and modification times), so the server folder list reads no folder through `node:fs` directly. The newest report and run are by modification time, then name.
- A `POST` with no `Origin` is refused too, and so is any URL with a `.` or `..` segment, before it is parsed.
- This ticket builds the plan's chosen page approach. Pages built on the server were chosen: no dependency, and they test like the terminal renderers.

## Definition of done

- [x] Tests written first (TDD) and passing: the server folder list on a temp `servers/` with copies of `fixtures/servers/orders` and `loose-schema`, and with one folder that fails to load
- [x] Tests for each refusal: no token, a wrong token, a foreign `Host`, a cross-origin `POST`, and a request for a path outside `--servers`
- [x] A test that a finding title holding `<script>` is escaped on the page
- [x] A test that no environment value reaches any page, with a fake `OPENROUTER_API_KEY` set
- [x] `ui` with a taken port exits `1`; with no server folder under `--servers` exits `1`
- [x] Typecheck, lint, build and the relevant tests pass
- [x] PIPELINE CLI table, `.claude/MAP.md` and `.claude/CLAUDE.md` commands updated
