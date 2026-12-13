# Check adapt phase 6 end to end

Branch: `feature/adapt-phase-6--acceptance`, from `epic/adapt-phase-6`. Step 4 of the [MCP spec 2026-07-28 plan](../../plans/MCP/SPEC-2026-07-28.md). Depends on tickets 60, 61 and 62.

## What is the problem we are trying to solve?

Nothing checks that the phase 6 changes together leave the analysers current with 2026-07-28 and `healthy` clean.

## Who is impacted?

Reviewers of the epic PR.

## What is the proposed solution?

A test that the spec watch finds nothing stale against the recorded 2026-07-28 versions fixture, and that `healthy` and `oauth-healthy` give zero findings.

## Technical approach

- `src/mcp/phase-6.e2e.test.ts`:
  - `checkMcpSpecVersions` on `fixtures/mcp-spec/versions.json` returns no stale analyser.
  - `runAdapt` on `healthy` and on `oauth-healthy` gives zero findings, with every analyser on and the fake model.
  - Each new problem fixture from tickets 60 and 61 gives exactly its findings.
- Mark the spec plan's steps done, and note in it that ticket 63 waits on the SDK.

## Definition of done

- [ ] The test above passes
- [ ] `npm run rules:watch` run once by hand reports nothing stale, noted in the PR
- [ ] Typecheck, lint, build and the relevant tests pass
- [ ] MCP `## Steps` and the spec plan updated
