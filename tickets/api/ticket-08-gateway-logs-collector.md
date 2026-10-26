# `gateway-logs` collector

Branch: `feature/api-phase-0--gateway-logs`, from `epic/api-phase-0`. Phase 0, ticket 8 of 9. Depends on [load spec](../archive/api/ticket-02-load-spec.md).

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
  - An unmatched path replaces id-like segments with `{}`: all digits, a UUID, or 16 or more characters mixing letters and digits. `/orders/ord_1001/history` becomes `/orders/{}/history`, not matched, `operation` unset.
- Lines whose request carried `X-Probe` with `probeTag` are dropped, if the gateway logs that header. The README notes companies should log it.
- Group by UTC hour, method, path and status. `count` and `p95Ms` (nearest rank) per group. Only the fields in `TrafficObservation` are kept: no IPs, user agents, keys or caller ids.
- Only hours after the last `TrafficObservation` in the observation log are recorded, so a rerun never double-counts.
- `gateway/healthy.jsonl`: a day of `api/v1` traffic, some lines tagged as probes. `gateway/undocumented-path.jsonl`: adds `GET /orders/{id}/history` calls.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `gateway/healthy` gives observations for `api/v1` operations only, every one with `operation` set and no probe traffic
- [ ] `gateway/undocumented-path` also gives `GET /orders/{}/history` with `operation` unset
- [ ] No observation contains a query string, IP or caller id from the fixture
- [ ] A second run over the same log records nothing
- [ ] `fixtures/README.md` updated
- [ ] Typecheck, lint and tests pass
