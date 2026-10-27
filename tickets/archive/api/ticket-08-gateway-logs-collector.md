# `gateway-logs` collector

Branch: `feature/api-phase-0--collectors`, from `epic/api-phase-0`, shared with tickets 05 to 07. Phase 0, ticket 8 of 9. Depends on [load spec](ticket-02-load-spec.md).

## What is the problem we are trying to solve?

The company's gateway already sees every request to their API. Its logs show what probes can't: endpoints that are live but not in the spec, operations whose error rate jumped, and deprecated operations still taking traffic. None of it reaches the spec agent.

## Who is impacted?

- MCP server maintainers, who learn about undocumented endpoints from real traffic.
- The company, whose callers' identities must not leave their logs.

## What is the proposed solution?

Read the company's exported gateway log, match each request to a spec operation, and record hourly counts per method, path and status as `TrafficObservation`s.

## Technical approach

- `src/api/collectors/gateway-logs.ts` exports `createGatewayLogsCollector(deps: { readLog: () => Promise<string> })`. It applies when `gateway` is set and `deps.spec` is given. The entry point passes `readLog`, so the collector never opens files itself.
- Each line is JSON. `GatewayFieldMap` gives the dotted path of each field: `request.method` reads `line.request.method`. A line missing a field, or with an unparseable value, is counted in the run summary as `unreadable` and skipped.
- Paths:
  - The query string is dropped before anything else.
  - A path matching a spec operation's templated path uses the spec path and sets `operation`.
  - An unmatched path replaces id-like segments with `{}`: all digits, a UUID, or any segment mixing letters and digits. (The 16-character minimum was dropped: it didn't match `ord_1001`, the example below.) A server base path such as `/v1` is stripped first. `/orders/ord_1001/history` becomes `/orders/{}/history`, not matched, `operation` unset.
- Lines whose request carried `X-Probe` with `probeTag` are dropped, if the gateway logs that header: `GatewayFieldMap` gains an optional `probe` path for it. The plan's collectors table, not the README, tells companies to log it.
- Group by UTC hour, method, path and status. `count` and `p95Ms` (nearest rank) per group. Only the fields in `TrafficObservation` are kept: no IPs, user agents, keys or caller ids.
- Only hours after the last `TrafficObservation` in the observation log are recorded, so a rerun never double-counts, and only complete hours (ended by `clock()`), so an hour in progress isn't cut short.
- `gateway/healthy.jsonl`: a day of `api/v1` traffic, some lines tagged as probes, recorded through the fake API by `fixtures/gateway/scripts/record.ts` (`npm run fixtures:gateway`). `gateway/undocumented-path.jsonl`: adds `GET /orders/{id}/history` calls.

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] `gateway/healthy` gives observations for `api/v1` operations only, every one with `operation` set and no probe traffic
- [x] `gateway/undocumented-path` also gives `GET /orders/{}/history` with `operation` unset
- [x] No observation contains a query string, IP or caller id from the fixture
- [x] A second run over the same log records nothing
- [x] `fixtures/README.md` updated
- [x] Typecheck, lint and tests pass
