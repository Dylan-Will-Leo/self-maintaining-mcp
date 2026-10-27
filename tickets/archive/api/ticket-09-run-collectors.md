# Run the collectors: `runCollectors`

Branch: `feature/api-phase-0--collectors`, from `epic/api-phase-0`, shared with tickets 05 to 08. Phase 0, ticket 9 of 9, last of phase 0. Depends on tickets 4 to 8.

## What is the problem we are trying to solve?

Each collector works alone, but nothing runs them together for a server, keeps one failure from stopping the rest, or checks phase 0's promises across all of them: no cost, no untagged requests, no response values in the log.

## Who is impacted?

- Anyone running collection for a company.
- Phase 1, which starts from the observation log this writes.

## What is the proposed solution?

Build `runCollectors` as specified in [API contracts](../../../plans/API/OVERVIEW.md#runcollectors), a `collect` CLI command around it, and one end-to-end test over `api/v1`.

## Technical approach

- `src/api/run-collectors.ts`, re-exported from `index.ts`:
  1. Find the newest `SpecObservation` in the log and load it with `loadSpec` as `deps.spec`. With none, only `spec-source` runs, then the rest use what it just collected.
  2. Run every collector whose `appliesTo(config)` is true. A collector that throws lands in `failed` with its reason; the others still run.
  3. Write every observation to the sink, then return the counts. Observations are written after each collector, so a later failure doesn't lose them; a sink failure rejects.
  4. When the newest spec observation doesn't load, every collector but `spec-source` lands in `failed`.
- `src/api/collectors/index.ts` exports `phase0Collectors(deps)`. Without `readGatewayLog`, `gateway-logs` fails with "pass --gateway-log" rather than silently not running.
- `collect` CLI command: `npx self-maintaining-mcp collect --config api.yaml --log observations.jsonl --gateway-log access.jsonl`. It's the only place that reads `process.env`, for the `probeKeyEnv` names, and the only place that opens files.
- `collect` prints the summary as JSON on stdout and exits `1` when a collector failed, `2` on bad flags. Run from the command line against `fixtures/` it can't reach the `*.test` hosts, so the probes record status `0` and `spec-source` fails; `collect-spec` seeds the spec first.
- End-to-end test, `src/api/run-collectors.e2e.test.ts`, with the fake API, `api/v1/api.yaml`, `gateway/healthy.jsonl` and a fixed clock:
  - Every collector writes observations, and the log parses with `parseObservationLog`.
  - Every request the fake API got carried `X-Probe`; none went to production with a method other than `GET` or `HEAD`; none exceeded a budget.
  - No string value from any recorded response or gateway line appears in the log, except the spec text itself.
  - A failing sandbox leaves the other collectors' observations in place and reports `sandbox-probe` in `failed`.

## Definition of done

- [x] Tests written first (TDD) and passing for each step and each end-to-end check
- [x] `collect` runs end to end against fixtures from the command line
- [x] Typecheck, lint and tests pass
- [x] Plan step 5 ticked off: the collectors in the plan table match what was built
