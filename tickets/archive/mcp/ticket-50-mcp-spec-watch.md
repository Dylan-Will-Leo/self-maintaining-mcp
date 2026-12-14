# Watch for new MCP spec versions

Branch: `feature/adapt-phase-5--mcp-spec-watch`, from `epic/adapt-phase-5`. Phase 5, ticket 50. Depends on [rule provenance](ticket-47-rule-provenance.md). The first deterministic step of [rule review](../../mcp/ticket-49-rule-review-plan.md).

## What is the problem we are trying to solve?

The security analysers cite MCP spec versions in their provenance, but nothing notices when a new version ships. Rules can fall behind the spec for months.

## Who is impacted?

Whoever maintains the analysers, and the users of every hosted server.

## What is the proposed solution?

A deterministic watch, no model: it reads the published list of MCP spec versions, compares it with the newest version any `provenance.basis` cites, and when a newer one exists, lists the analysers that cite an older version. It reports; it changes nothing.

## Technical approach

- `src/mcp/spec-watch.ts`: `checkMcpSpecVersions(settings, { fetch, clock })` returns `{ newest: string; cited: string; stale: AnalyserName[] }`. Versions are the dated strings the spec uses, such as `2025-06-18`.
- The version list URL is a constant in code, like the OpenRouter base URL. Fetching uses the injected `fetch`, with a timeout and no credentials.
- Tests use a recorded fixture page in `fixtures/mcp-spec/versions.json`, never the network.
- `npm run rules:watch` prints the result as JSON; a schedule can run it. PIPELINE may fold it into a later `rules` command.

## Definition of done

- [x] Tests written first (TDD) with a fake `fetch`: a fixture with a newer version lists the analysers citing older ones; the current version lists none
- [x] A fetch failure returns an error result, never throws past the command
- [x] No test touches the network
- [x] Typecheck, lint and the relevant tests pass
- [x] MCP phase 5 list updated
