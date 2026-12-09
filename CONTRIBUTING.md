# Contributing

Thanks for helping. This guide covers what an outside contributor needs. The maintainers' full workflow, including epics, is in [`.claude/CLAUDE.md`](.claude/CLAUDE.md).

The project is licensed under [Apache 2.0](LICENSE). By opening a PR, you agree your contribution is licensed the same way, as section 5 of the licence says. For a large change, open an issue first.

## Set up

You need Node 24 or later, npm and git.

```sh
git clone https://github.com/<you>/self-maintaining-mcp.git
cd self-maintaining-mcp
npm ci
npm run lint && npm run typecheck && npm run build && npm test
```

Tests use fixtures and fakes, never the network or a real model, so they need no keys. A full run takes several minutes; `npx vitest run src/mcp` runs one area.

Find your way around with [`plans/OVERVIEW.md`](plans/OVERVIEW.md) (goal, architecture, glossary) and [`.claude/MAP.md`](.claude/MAP.md) (where each part lives).

## Pick the work

- **A bug or idea:** open an issue with the bug report or feature request template.
- **An open ticket:** tickets are in [`tickets/<area>/`](tickets/), one markdown file each. Say on an issue which one you're taking.
- **Something new and larger:** write a ticket first, in the format of the existing ones, and open it as its own PR or with your change.

## Make the change

1. Branch from `main`: `feature/<slug>`, `fix/<slug>` or `chore/<slug>`, kebab-case.
2. Write the failing test first, against [`fixtures/`](fixtures/README.md). Tests sit next to the source as `<file>.test.ts`.
3. Write the minimum code to pass, then refactor with the tests green.
4. Run lint, typecheck and the tests for the folders you touched.
5. Update any plan or doc the change affects, and tick the ticket's definition of done.

Rules that break things when missed:

- **No real network, MCP servers, OpenRouter or `claude` calls in tests.** Use fixtures and fakes.
- **stdio MCP servers never write to stdout** outside the transport. Logs go to stderr.
- **Dependencies, config, clock and model are passed in**, never imported singletons. Only `src/bin.ts` reads `process.env`.
- **Model output is untrusted input.** Validate it with zod before acting on it.
- **No secrets** in code, tests, fixtures or config. Fixtures use obviously fake values.
- Code imports another area only through its entry point, and no area imports `src/pipeline/`.
- Use the terms from the [glossary](plans/OVERVIEW.md#glossary).

## Commit and open a PR

- One ticket, one commit, with a message in the form `<type>: <description>`. Types: `feat`, `fix`, `refactor`, `docs`, `test`, `chore`, `perf`, `ci`. The body lists what a reviewer should know.
- Open the PR into `main` and fill in the template.
- CI on a fork's PR waits for a maintainer to approve the run. It runs lint, typecheck, build and tests on Ubuntu, Windows and macOS, plus a secret scan and a licence check. The `ci` check must pass.
- A maintainer reviews, and squash-merges once every review thread is resolved.

If you use a coding assistant, [`.claude/skills/`](.claude/skills/) holds the project's rules for tests, tickets, docs, reviews and PRs.

## Security

Report a vulnerability privately, as [`SECURITY.md`](SECURITY.md) says, not in a public issue.
