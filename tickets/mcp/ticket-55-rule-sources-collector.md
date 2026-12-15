# `collectRuleSources`: fetch the allow-listed rule sources

Branch: `feature/rule-review--rule-sources-collector`, from `epic/rule-review`. Step 1 of the [rule review plan](../../plans/MCP/RULE-REVIEW.md).

## What is the problem we are trying to solve?

Rule review needs the current text of its sources, and only the ones that changed, so it doesn't pay to re-read the same pages every run. Nothing fetches them.

## Who is impacted?

The rule review model step, and whoever maintains the security analysers.

## What is the proposed solution?

A collector reads each allow-listed source, sends the last ETag, and returns only the documents that changed, plus the new state to store. A source that fails doesn't stop the others.

## Technical approach

- `src/mcp/rule-sources.ts`: `RULE_SOURCES` (name, URL or file), `RuleSourceStateSchema`, `collectRuleSources(state, deps)` as in the plan.
- Web sources: injected `fetch`, `credentials: 'omit'`, `AbortSignal.timeout(timeoutMs)`, `If-None-Match` when the state holds an ETag. `304` means unchanged; no ETag in the response means compare by SHA-256.
- `mcp-spec-changelog` fetches one changelog page per version newer than the provenance cites, from `checkMcpSpecVersions`.
- `missed-attacks` reads `rule-review/missed.jsonl` (`{ reported, description, analyser? }` per line) through `readFile`.
- Fixtures: one recorded page per web source under `fixtures/rule-sources/`, fetched once without credentials, and a `missed.jsonl` with one fake entry.

## Definition of done

- [ ] Tests written first (TDD) with a fake `fetch`: changed sources are returned, `304` and same-hash sources aren't, a failed source lands in `failed`
- [ ] Every request has no credentials and a timeout
- [ ] No test touches the network
- [ ] Typecheck, lint and the relevant tests pass
- [ ] Rule review plan updated with anything the build changed
