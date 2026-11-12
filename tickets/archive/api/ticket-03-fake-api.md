# Fake API for probe tests

Branch: `feature/api-phase-0--fake-api`, from `epic/api-phase-0`. Phase 0, ticket 3 of 9. Depends on [load spec](ticket-02-load-spec.md).

## What is the problem we are trying to solve?

Probe tests can't call a real API, but they need realistic responses, headers and failures: a `304` for a conditional request, a `401` for a bad key, a `Sunset` header, a response that drifted from the spec. Nothing serves them.

## Who is impacted?

Everyone building the probe and spec URL collectors.

## What is the proposed solution?

A fake `fetch` that serves an `api/<name>` fixture's recorded responses and records every request it gets, so tests can assert what a probe sent.

## Technical approach

- `test/fake-api.ts` exports `createFakeApi(fixture: string, options?)`, resolving to `{ fetch: typeof fetch; requests: readonly Request[] }`. `fakeApiFrom` builds the same from a loaded spec and response texts, without reading files.
- Routes come from the fixture's `openapi.yaml`: a request matches an operation by method and templated path, on either listed server. No match is a `404`.
- Responses come from `api/<name>/responses/<operationId>.json`: `{ status, headers, body }`. A missing file answers with the spec's first documented status and no body.
- `GET /openapi.yaml` on the production server serves the spec itself, for the spec URL poll.
- Behaviour every probe test needs:
  - No `X-Api-Key`, or one that isn't `fake-probe-key`, gets a `401`.
  - Each response carries an `ETag`, the hash of its file. A matching `If-None-Match` gets a `304`.
  - `options.sunset` adds `Deprecation` (`@<unix seconds>`, RFC 9745) and `Sunset` headers to named operations, from each one's `deprecatedAt` and `sunsetAt`.
  - `options.failWith` makes named operations answer `500`, or reject as a network error.
- `api/v1/responses/` holds one recorded response per operation, realistic with fake values, matching the `api/v1` spec exactly.
- `api/v1-drifted/` copies `api/v1`, with `getOrder.json` lacking `customer`. It backs `spec-drift` in phase 2 and a probe test here.

## Definition of done

- [x] Tests written first (TDD) and passing for routing, the `401`, the `304` and both failure modes
- [x] Every `api/v1` recorded response matches its operation's response schema in `api/v1/openapi.yaml`
- [x] `api/v1-drifted` differs from `api/v1` only in `getOrder.json`
- [x] `fixtures/README.md` updated
- [x] Typecheck, lint and tests pass
