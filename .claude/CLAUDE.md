# self-maintaining-mcp

A team of AI agents that maintains, improves and optimises MCP servers and integrates API changes. See `README.md` for the problem and `plans/OVERVIEW.md` for the design.

## Stack

- TypeScript (strict, ESM), Node 24, npm
- `@modelcontextprotocol/sdk` for MCP servers and clients
- LangChain.js with all models through OpenRouter, or local Claude Code when `ADAPT_MODEL_PROVIDER=claude-code`
- zod at every boundary, Vitest for tests

## Layout

```
plans/OVERVIEW.md          # goal, areas, architecture, roadmap, glossary
plans/OPEN-SOURCE.md       # the release checklist
plans/<AREA>/OVERVIEW.md   # API, MCP, CODE-FACTORY, PIPELINE: scope, types, contracts, steps
tickets/<area>/ticket-<slug>.md          # open tickets
tickets/archive/<area>/ticket-<slug>.md  # done tickets: the log of past work
config/adapt.yaml          # adapt settings: every tunable analyser, model and report value
fixtures/                  # dummy MCP servers, API specs, logs, recorded LLM responses
memory/agents/             # code factory agent skills and lessons, loaded at runtime
src/<area>/                # code, tests next to source as <file>.test.ts
src/bin.ts                 # CLI entry point: the only code that reads process.env
test/                      # cross-area fixtures helpers and fakes
scripts/                   # npm run entry points, such as demo:setup
.claude/MAP.md             # where each part lives
.claude/skills/            # project skills, see below
```

Areas are `API`, `MCP`, `CODE-FACTORY` and `PIPELINE`. Code and ticket folders use the lowercase name (`src/code-factory/`, `tickets/code-factory/`). Code imports another area only through its public entry point. `PIPELINE` may import every area; no area imports `PIPELINE`.

## Skills

Use the project skill for the task instead of improvising. Each skill holds the full rules; don't repeat them here.

| Task | Skill |
|---|---|
| Write or edit a plan, `README.md`, a `.claude/` file or any doc | `docs` |
| Write or draft a ticket | `ticket` |
| Write, scaffold or run tests, add a fixture | `test` |
| Review changes, or self-check a diff before finishing | `review` |
| Write a PR description | `pr` |

## Workflow

1. Understand the work: read `plans/OVERVIEW.md` and the area `OVERVIEW.md`. If the work isn't described yet, write a ticket (`ticket`) or update the plan (`docs`).
2. Write the failing test first, against `fixtures/` (`test`).
3. Write the minimum code to pass, then refactor with the tests green.
4. Run lint, typecheck and the relevant tests: the files and folders the change touches, plus its epic's area (commands below). Don't run the full suite locally; CI runs it.
   Throughout: tick each definition of done item in the ticket file as soon as it's met (`ticket`).
5. Review the diff against the conventions (`review`) and delete comments that don't earn their keep.
6. Update any plan or doc the change affects (`docs`).
7. When every definition of done item is ticked, move the ticket to `tickets/archive/<area>/` (`ticket`).
8. Commit the ticket as **one commit** on its own branch, after `review` finds no errors. The message body lists what a reviewer should know. Then start the next ticket.

## Commands

| Target | Command |
|---|---|
| Install | `npm ci` |
| Lint | `npm run lint` |
| Typecheck | `npm run typecheck` |
| Build | `npm run build` |
| All tests | `npm test` |
| One test file | `npx vitest run src/mcp/diff-tools.test.ts` |
| One area | `npx vitest run src/code-factory` |
| The built binary, end to end | `npm run build && npx vitest run src/pipeline/bin.e2e.test.ts` |
| Regenerate log fixtures | `npm run fixtures:logs` |
| Regenerate report fixtures | `npm run fixtures:reports` |
| Build the demo | `npm run demo:setup -- --out <dir>`, then [`plans/PIPELINE/DEMO.md`](../plans/PIPELINE/DEMO.md) |
| Open the web UI on server folders | `npm run build && node dist/bin.js ui --servers <dir>`, see [`plans/PIPELINE/WEB-UI.md`](../plans/PIPELINE/WEB-UI.md) |
| Record the demo GIF (vhs, model calls) | `npm run demo:record`, see [`plans/PIPELINE/DEMO.md`](../plans/PIPELINE/DEMO.md#recording-the-demo-gif) |
| Edit a raw recording into the GIF and clips (ffmpeg, uv) | `scripts/demo-edit/edit.sh <raw.mp4>`, see [`plans/PIPELINE/DEMO.md`](../plans/PIPELINE/DEMO.md#editing-the-recording) |
| List analyser rules not reviewed in 180 days | `npm run rules:stale` |
| Check for a newer MCP spec than the analysers cite (network) | `npm run rules:watch` |
| Check production dependency licences against the allowlist | `npm run licences` |
| Scan for committed secrets ([gitleaks](https://github.com/gitleaks/gitleaks) 8.30.1) | `gitleaks git --config .gitleaks.toml --redact` |

CI (`.github/workflows/ci.yml`) runs lint, typecheck, build and tests on Ubuntu, Windows and macOS for PRs into `main` and pushes to `main`. On Ubuntu it also scans the new commits for secrets and checks licences. `ci` fails when any job fails. PRs into an epic don't run CI. The `Main Protection` ruleset requires a PR into `main` with one approval, a green `ci` and 90% coverage. Only org admins can create `v*` release tags.

## Rules that must not slip

The `review` and `test` skills hold the full conventions. These are the ones that break things when missed:

- **No real network, MCP servers, OpenRouter or `claude` calls in tests.** Use fixtures and fakes.
- **stdio MCP servers never write to stdout** outside the transport. Logs go to stderr.
- **Dependencies, config, clock and model are passed in**, never imported singletons or read from `process.env` inside logic.
- **Model output is untrusted input.** Validate it with zod before acting on it.
- **Anything that writes to a user's repo refuses a dirty working tree** and works on a new branch.
- **No secrets** in code, tests, fixtures or config. Fixtures use obviously fake values.
- Use the terms from `plans/OVERVIEW.md` `## Glossary` in code and docs. Same concept, same name.

## Git

- Branches: `feature/<slug>`, `fix/<slug>`, `chore/<slug>`, kebab-case, branched from `main`.
- **One ticket, one commit.** Never mix two tickets in one commit. Working a ticket is the request to commit it: once its definition of done is met and `review` finds no errors, commit it.
- Push or open a PR only when asked.

### Epics

A feature too big for one PR is an epic: one `epic/<epic>` branch that collects its sub-features.

```
main
└── epic/spec-diff                         # merges into main
    ├── feature/spec-diff--load-spec       # merges into epic/spec-diff
    └── feature/spec-diff--detect-removed
```

- Sub-feature branches are `feature/<epic>--<slug>`, branched from the epic. Git can't hold both `epic/x` and `epic/x/y`, so don't nest.
- A sub-feature that depends on one not yet merged into the epic branches from that sub-feature's branch instead. Its PR targets the epic once the first one is merged.
- Sub-feature PRs target the epic branch and are squash-merged: one commit per sub-feature.
- The epic PR targets `main` and uses a merge commit, not a squash, so `main` keeps one commit per sub-feature.
- Merge `main` into the epic at least weekly, and before opening the epic PR. Don't rebase an epic others branch from.
- Every merge into the epic leaves it green. CI doesn't run on PRs into an epic, so run lint, typecheck, build and the relevant tests locally before each sub-feature commit. The epic PR into `main` runs the full suite in CI.
- Keep epics short. If an epic outlives a few weeks, ship finished sub-features to `main` behind a config flag instead.
