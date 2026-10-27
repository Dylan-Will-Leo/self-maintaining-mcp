# `spec-source` collector

Branch: `feature/api-phase-0--spec-source`, from `epic/api-phase-0`. Phase 0, ticket 4 of 9. Depends on [load spec](ticket-02-load-spec.md) and [fake API](ticket-03-fake-api.md).

## What is the problem we are trying to solve?

The spec agent only learns about a spec change if someone hands it the new spec. The company changes the spec in their own API repo, so the change should reach us from there, at the moment it's made, without anyone remembering to send it.

## Who is impacted?

- The company's API team, who shouldn't have to tell us about changes.
- MCP server maintainers, who hear about a change before it ships instead of after.

## What is the proposed solution?

Two ways in, both producing a `SpecObservation`:
- **CI:** a `collect-spec` command the company adds to their API repo's CI, run on every PR and deploy. Changes are caught before release.
- **URL poll:** for companies without the CI step yet, poll the published spec URL with `If-None-Match`. An unchanged spec costs one `304`.

## Technical approach

- `src/api/collectors/spec-source.ts` exports `createSpecSourceCollector()`. It applies when `spec.url` is set. It `GET`s the URL with `If-None-Match` set to the last `ref` it saw, read from the observation log. A `304` records nothing. A `200` records a `SpecObservation` with `origin: 'url'` and the new `ETag` as `ref`. No `ETag` means the `ref` is the SHA-256 of the body, and an unchanged hash records nothing.
- `src/api/cli/collect-spec.ts` implements the [`collect-spec` contract](../../../plans/API/OVERVIEW.md#collect-spec): reads `--spec`, checks it with `loadSpec`, appends a `SpecObservation` with `origin: 'ci'` and `--ref` as `ref`. It never calls the API.
- `package.json` gains a `bin` entry for `self-maintaining-mcp`, with `collect-spec` as its first command. `src/bin.ts` wires `process` to `runCli` in `src/cli.ts`, which dispatches to commands; the commands take their dependencies as arguments.
- `templates/github/collect-spec.yml`: a GitHub Actions job the company copies into their API repo. It runs `collect-spec` on PRs and pushes that touch the spec, and uploads the observation as a build artifact. How the artifact reaches us is an open question in the plan.
- Both paths record the spec text exactly as committed or served. It's the company's own spec, not a response value.

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] `collect-spec` on `api/v1/openapi.yaml` appends one valid `SpecObservation`, and on each `api/invalid` spec exits `1` with the `InvalidSpec` reason
- [x] The URL poll against the fake API records one observation, then nothing on the next run (`304`)
- [x] The URL poll sends `X-Probe` with `probeTag`
- [x] Typecheck, lint and tests pass

## Out of scope

- Delivering CI observations to us — open question in the plan. Phase 0 writes a file.
