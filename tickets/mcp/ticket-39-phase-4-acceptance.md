# Phase 4 acceptance

Branch: `feature/adapt-phase-4--phase-4-acceptance`, from `epic/adapt-phase-4`. Phase 4, ticket 39. Depends on tickets 37 and 38.

## What is the problem we are trying to solve?

`mcp-oauth` is tested alone. Plan step 10 is about the whole run: an OAuth server's clean baseline gives zero findings, and `api-keys` and `mcp-oauth` each run only on their own kind of auth.

## Who is impacted?

Everyone building `PIPELINE` on the adapt report, and anyone demoing it on an OAuth server.

## What is the proposed solution?

Add `mcp-oauth` to the default list and extend the end-to-end matrix.

## Technical approach

- `src/mcp/analysers/index.ts`: `defaultAnalysers()` becomes phase 1, 2, 3, then 4. Export `phase4Analysers()` from `src/mcp/index.ts`.
- `src/mcp/run-adapt.e2e.test.ts` rows to add:

  | `mcp` | `config` | `logs` | Expected findings (`analyser` `method` → target) |
  |---|---|---|---|
  | `healthy` | `oauth-healthy` | `healthy` | None. `skipped` lists `api-keys`, `expired-permissions` and `secret-exposure` |
  | `healthy` | `oauth-weak` | `healthy` | `mcp-oauth` rules → the six `auth.oauth.*` fields |

- Existing `api-key` rows now also list `mcp-oauth` in `skipped`. Update their expectations.
- The demo snapshot stays as it is, apart from `mcp-oauth` in `## Skipped`.

## Definition of done

- [ ] Tests written first (TDD) and passing for every new matrix row
- [ ] `phase4Analysers()` and `defaultAnalysers()` exported from `src/mcp/index.ts`
- [ ] `oauth-healthy` gives no findings and no dead letters, and skips `api-keys`
- [ ] Every `api-key` row skips `mcp-oauth`
- [ ] Typecheck, lint and tests pass
- [ ] Plan step 10 links point at the archived tickets, and the `mcp-oauth` row matches what was built
