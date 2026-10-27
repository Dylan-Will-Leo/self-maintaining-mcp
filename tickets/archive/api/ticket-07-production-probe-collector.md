# `production-probe` collector

Branch: `feature/api-phase-0--collectors`, from `epic/api-phase-0`, shared with tickets 05, 06 and 08. Phase 0, ticket 7 of 9. Depends on [sandbox probe](ticket-06-sandbox-probe-collector.md).

## What is the problem we are trying to solve?

Sandbox and production drift apart: a config flag, a hotfix deployed only to production, a gateway rule. Operations no agent has called recently show no traffic, so gateway logs can't vouch for them. Production has to be checked directly, without any risk to real data and without costing the company money or quota.

## Who is impacted?

- MCP server maintainers, who need to know production still matches the spec.
- The company, whose production traffic and data must be untouched.

## What is the proposed solution?

Call a short allow-list of safe operations in production, a few times a day at most, with conditional requests so most calls cost a `304`.

## Technical approach

- `src/api/collectors/production-probe.ts` exports `createProductionProbeCollector()`. It applies when `production` is set and `deps.spec` is given.
- Reuses the sandbox probe's request building and response recording in `src/api/collectors/probe-request.ts`, where ticket 06 put them.
- `ProbeObservation.headers` gains `etag`, recorded by both probes, so the log holds the last `ETag` to send. Only `production-probe` observations count toward its ETags and budget.
- **Only `GET` and `HEAD`.** An operation in `production.operations` with any other method fails the collector before any request. This check doesn't trust the config: it reads the method from the spec.
- Each request sends `If-None-Match` with the last `ETag` seen for that operation, if the observation log has one. A `304` records a `ProbeObservation` with status `304` and no shape.
- **Daily budget:** before each request, count today's `production-probe` observations in the log, by UTC date from `clock()`. At `dailyBudget`, stop and report `over budget`. The budget holds across runs and restarts because the log is the counter.
- Same headers, timeout and key handling as the sandbox probe.

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] Against `api/v1`: one observation each for `getOrder` and `listOrders`, then `304`s on the next run
- [x] `deleteOrder` in `production.operations` fails the collector with no request sent
- [x] With 19 of 20 calls already in today's log, exactly one request is sent; the next UTC day the budget resets
- [x] Typecheck, lint and tests pass
