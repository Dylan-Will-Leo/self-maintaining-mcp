# Server folder and its loader: `loadServerFolder`

Branch: `feature/pipeline-phase-0--server-folder`, from `epic/pipeline-phase-0`. Phase 0, ticket 1 of 8. Every other phase 0 ticket depends on it.

## What is the problem we are trying to solve?

Every area entry point takes a validated context, but nothing builds one from disk. `runAdapt` needs an `AdaptContext`, `runSpecAgent` a `SpecContext` and `runCodeFactory` a repo and settings, and today only tests assemble them, from `fixtures/`. There is no agreed place for what we keep about one server: its adapt override, source config, logs and reports.

## Who is impacted?

- Anyone running the software against a real MCP server.
- Every later CLI command, which would otherwise parse files its own way.

## What is the proposed solution?

One server folder per MCP server, outside its repo, with a `pipeline.yaml` that points at the repo checkout. One loader reads and validates the folder and the config files in the repo, and names the file and field when anything is wrong. Layout and types: [PIPELINE server folder](../../../plans/PIPELINE/OVERVIEW.md#server-folder).

## Technical approach

- New area folder `src/pipeline/` with `index.ts`. PIPELINE may import every area's `index.ts`; no area imports PIPELINE. Add the rule to `test/area-boundaries.test.ts`.
- `src/pipeline/pipeline-config.ts`: `PipelineConfigSchema`, strict, as in [PIPELINE types](../../../plans/PIPELINE/OVERVIEW.md#types). `budget` reuses the `RunBudget` keys, each optional and positive. `tools.command` has at least one entry.
- `src/pipeline/server-folder.ts`: `loadServerFolder(dir, { readFile, defaults })`:
  1. Read `pipeline.yaml`, resolve `repo` against the folder.
  2. Read `server.yaml` and `permissions.yaml` from the repo, and `tool-snapshot.yaml`, `api-bindings.yaml` and `api-snapshot.yaml` when present.
  3. Merge `adapt.yaml`, when present, onto `defaults` with `parseAdaptSettings`.
  4. Read `api.yaml` when present, with `ApiSourceConfigSchema`.
  5. Check `pipeline.server` equals `server.yaml` `name`.
- `InvalidServerFolder` names the file and the zod path. It wraps `InvalidAdaptInput` and `InvalidApiInput` rather than replacing their messages.
- Fixtures, per the [PIPELINE fixtures](../../../plans/PIPELINE/OVERVIEW.md#fixtures): `fixtures/servers/orders/`, `fixtures/servers/loose-schema/` and `fixtures/servers/invalid/`. `repo` is filled in by a helper, `createServerFolderFixture(name, repo)` in `test/fixtures.ts`, which copies the folder to a temp dir and points it at a `createRepoFixture` repo.

## Definition of done

- [x] Tests written first (TDD) and passing for each load step and each `InvalidServerFolder` case
- [x] `fixtures/servers/orders` loads with no override; an override that only tunes an optimisation analyser loads and merges
- [x] An override that disables a security analyser, a missing `server.yaml` and a name mismatch each throw naming the file
- [x] `test/area-boundaries.test.ts` checks no area imports `src/pipeline/`
- [x] Typecheck, lint and the relevant tests pass
- [x] PIPELINE plan step 1 updated; glossary entries for **Server folder** and **Pipeline config** still match the code
