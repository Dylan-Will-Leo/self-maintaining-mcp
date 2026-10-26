# Repo, report and GitHub fixtures

Branch: `feature/code-factory--fixtures`, from `epic/code-factory`. Ticket 2 of 17. Depends on [shared code](../archive/code-factory/ticket-01-shared-code.md).

## What is the problem we are trying to solve?

The code factory changes a real git repo and opens a PR. Tests need a throwaway MCP server repo with a known problem, adapt reports that match it, and a GitHub that records PRs instead of opening them.

## Who is impacted?

Everyone building tickets 3 to 17.

## What is the proposed solution?

Build temp git repos from the `mcp/` and `config/` fixtures we already have, commit two adapt reports produced by `runAdapt`, and add a fake GitHub client.

## Technical approach

- `fixtures/repos/template/`: the files every fixture repo needs besides its server:
  - `package.json`, with `test`, `lint` and `typecheck` scripts;
  - `tsconfig.json`;
  - `test/server.test.ts`, which lists the server's tools in memory.
- `createRepoFixture({ mcp, config })` in `test/fixtures.ts`:
  - copies the template;
  - copies `fixtures/mcp/<mcp>/server.ts` to `src/server.ts`, and `fixtures/config/<config>/*.yaml` to the repo root;
  - symlinks this repo's `node_modules`, so `npm test` inside it needs no install and no network;
  - runs `git init` and makes one commit in a temp dir;
  - returns the path and a cleanup function. Tests never change `fixtures/` in place.
- `fixtures/reports/loose-schema.json` and `fixtures/reports/healthy.json`: adapt reports for `mcp/loose-schema` and `mcp/healthy` with `config/healthy` and `logs/healthy`.
  - A test checks each still equals what `runAdapt` produces with the fake model, so they can't drift.
  - `loose-schema` holds a `tool-schema` finding on `list_orders` and a `rug-pull` finding.
- `test/fake-github.ts`: `createFakeGitHub()` implements `GitHubClient` from the [plan](../../plans/CODE-FACTORY/OVERVIEW.md#types), and records each PR it is asked to open.
- Add the fixtures to `fixtures/README.md`, one row each.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] A repo built from `mcp/healthy` and `config/healthy` passes its own `npm test`, `npm run lint` and `npm run typecheck`, with no network
- [ ] A repo built from `mcp/loose-schema` has a clean working tree and one commit
- [ ] `reports/healthy.json` and `reports/loose-schema.json` equal fresh `runAdapt` output
- [ ] The fake GitHub records the repo, branch, title and body of each PR
- [ ] Typecheck, lint and tests pass
- [ ] `fixtures/README.md` and the fixtures section of `plans/CODE-FACTORY/OVERVIEW.md` updated
