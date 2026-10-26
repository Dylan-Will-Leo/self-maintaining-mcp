# Source config and observation log

Branch: `feature/api-phase-0--source-config`, from `epic/api-phase-0`. Phase 0, ticket 1 of 9: every collector depends on it.

## What is the problem we are trying to solve?

Collectors need to know where to read from for each server, and need one place and one format to write what they see. Neither exists, and `src/api/` doesn't exist yet.

## Who is impacted?

- Everyone building collectors.
- The spec agent, which reads the observation log.

## What is the proposed solution?

Add `api.yaml` and the observation log as specified in [API contracts](../../../plans/API/OVERVIEW.md#source-config), with the types from [API types](../../../plans/API/OVERVIEW.md#types).

## Technical approach

- New files in `src/api/`, re-exported from `src/api/index.ts`:

  | File | Exports |
  |---|---|
  | `source-config.ts` | `ApiSourceConfigSchema`, `ApiSourceConfig`, `GatewayFieldMap` |
  | `observation.ts` | `ObservationSchema`, `Observation`, `SpecObservation`, `ProbeObservation`, `TrafficObservation`, `ResponseShapeSchema`, `CollectorName` |
  | `observation-log.ts` | `parseObservationLog(text)`, `ObservationSink`, `createMemoryObservationSink()`, `createJsonlObservationSink(path)` |
  | `invalid-api-input.ts` | `InvalidApiInput`, thrown with the file and the zod error |

- `ApiSourceConfigSchema` rules:
  - `probeTag` is required, so no probe can run untagged.
  - `probeKeyEnv` matches `^[A-Z][A-Z0-9_]*$`. The schema is strict, so a field holding a key value, such as `probeKey`, fails.
  - `baseUrl` and `spec.url` are `https` URLs. `http` is allowed only for `localhost` and `*.test` hosts, for fixtures.
  - `maxCallsPerRun` and `dailyBudget` are positive integers. `production.operations` is non-empty.
- `ObservationSchema` is a discriminated union on `kind`. `ResponseShapeSchema` is recursive and strict, so a shape can't carry an `example` or `value`.
- The sinks follow `src/mcp/usage-sink.ts`. `parseObservationLog` follows `parseUsageLog`: an error names the line that failed.
- `fixtures/api/v1/api.yaml` enables every collector against `*.test` hosts.
- `test/fixtures.ts` gains `loadSourceConfigFixture(name)`.

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] `api/v1/api.yaml` parses, and a config with a `probeKey` value, a missing `probeTag` or an `http` production URL each fails with `InvalidApiInput`
- [x] Each observation kind round-trips through the JSONL sink and `parseObservationLog`
- [x] A response shape with a value in it fails `ObservationSchema`
- [x] `fixtures/README.md` lists `api/v1/api.yaml`
- [x] Typecheck, lint and tests pass
