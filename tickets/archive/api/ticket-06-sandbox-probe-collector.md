# `sandbox-probe` collector

Branch: `feature/api-phase-0--collectors`, from `epic/api-phase-0`, shared with tickets 05, 07 and 08. Phase 0, ticket 6 of 9. Depends on [fake API](ticket-03-fake-api.md) and [response shapes](ticket-05-response-shape.md).

## What is the problem we are trying to solve?

The spec can say one thing while the API does another: a field dropped without a spec update, a new status, a deprecation announced only in headers. The only way to know is to call every operation, writes included. That's only safe where nothing real happens: the company's sandbox or staging.

## Who is impacted?

- MCP server maintainers, who hear about undocumented changes before production gets them.
- The company, whose sandbox and probe key make this free.

## What is the proposed solution?

On each run, call every operation in the newest spec once against the sandbox, with the probe key, and record each response as a `ProbeObservation`.

## Technical approach

- `src/api/collectors/sandbox-probe.ts` exports `createSandboxProbeCollector()`. It applies when `sandbox` is set and `deps.spec` is given.
- Building each request:
  - Values come from the spec: a parameter's or body's `example`, else the first of `examples`, else its `default`, else the first `enum` value.
  - An operation with a required value that has none is not called. It's recorded in the run summary as `no example` and observes nothing.
- Order: safe methods first, then `POST`, `PUT` and `PATCH`, then `DELETE`, each group in spec order. A delete never removes a record before the read that needs it.
- Every request sends `X-Api-Key` with the probe key from `deps.probeKeys.get(probeKeyEnv)` and `X-Probe` with `probeTag`. A missing key fails the collector before any request.
- At most `maxCallsPerRun` requests. Operations past the limit are reported as `over budget`.
- `collect` returns `{ observations, skipped }`, so `no example` and `over budget` have somewhere to go. `spec-source` returns `skipped: []`. Request building and sending live in `src/api/collectors/probe-request.ts` from the start, for ticket 07 to reuse.
- Each response becomes a `ProbeObservation`: status, `durationMs`, `Content-Type`, `Deprecation` and `Sunset` headers, and `shapeOf(body)` for JSON bodies. Nothing else from the response is kept.
- A rejected request (network error, timeout after 10 s) is recorded as status `0` with no shape, so `spec-drift` can tell "unreachable" from "changed".
- The probe key never appears in an observation, an error message or a log line.

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] Against `api/v1` with the fake API: four observations, one per operation, the delete last, every request carrying both headers
- [x] Against `api/v1-drifted`: the `getOrder` shape lacks `customer`
- [x] `maxCallsPerRun: 2` sends exactly two requests
- [x] A missing probe key sends no request, and the failure reason doesn't contain any key
- [x] Typecheck, lint and tests pass
