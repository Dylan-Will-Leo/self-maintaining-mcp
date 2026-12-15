# `deprecation-headers` analyser

Branch: `feature/api-phase-2--deprecation-headers`, from `epic/api-phase-2`. Phase 2, ticket 32. Depends on [observation signals](ticket-30-observation-signals.md).

## What is the problem we are trying to solve?

APIs often announce a deprecation in `Deprecation` and `Sunset` response headers before the spec marks the operation `deprecated`. `deprecated-operations` reads only the spec, so the warning never reaches the MCP server's maintainers.

## Who is impacted?

Maintainers of tools bound to the deprecated operation, who lose it on the sunset date.

## What is the proposed solution?

A rules analyser reports a probe response with a `Deprecation` or `Sunset` header for an operation the newest spec doesn't mark deprecated, with the same urgencies as `deprecated-operations`.

## Technical approach

- `src/api/analysers/deprecation-headers.ts`, category `compatibility`, from `ProbeSignal.deprecation` and `.sunset`.
- Parse `Sunset` as an HTTP date (RFC 8594) and `Deprecation` as an HTTP date or `@<epoch>` (RFC 9745). An unparseable header is still reported, without a date.
- Urgency: as [API urgency](../../../plans/API/OVERVIEW.md#urgency): `high` with a sunset within `sunsetWithinDays` on a bound operation, otherwise `medium`, as `nearSunsetUrgency` and `urgency` in `config/spec.yaml`. Reuse the sunset check from `deprecated-operations`: `sunsetState` in `analysers/sunset.ts`.
- An operation already marked deprecated in the spec is left to `deprecated-operations`, so the two never report the same thing.
- New fixture `api/v1-deprecation-header/`: `api/v1` with a recorded `listOrders` response carrying `Deprecation` and `Sunset`, hand-copied like `api/v1-drifted`.
- Routes to `api-compatibility`, already in `ROUTES`.

## Definition of done

- [x] Tests written first (TDD)
- [x] `api/v1-deprecation-header` yields one finding on `listOrders` naming `list_orders`, with the sunset date
- [x] `api/v2-deprecated-endpoint` with the same headers yields no `deprecation-headers` finding
- [x] `api/v1` yields none
- [x] Typecheck, lint and the relevant tests pass
- [x] API analysers table and fixtures list updated
