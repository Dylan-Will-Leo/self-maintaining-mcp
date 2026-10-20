# Render the adapt report as Markdown

Branch: `feature/adapt-phase-1--render-report`, from `epic/adapt-phase-1`. Phase 1, ticket 3 of 10. Depends on [run adapt](../archive/mcp/ticket-02-run-adapt.md). Can run in parallel with the analyser tickets.

## What is the problem we are trying to solve?

An adapt report is JSON. MCP server maintainers need to read it quickly, most urgent first, without scrolling through raw objects.

## Who is impacted?

MCP server maintainers reading adapt reports, and anyone demoing the adapt agent.

## What is the proposed solution?

Build `renderReport` as specified in [MCP contracts](../../plans/MCP/OVERVIEW.md#renderreport). It turns a report into Markdown, grouped by urgency, with each finding in the format of the plan's example finding.

## Technical approach

- `src/mcp/render-report.ts` exports `renderReport(report: AdaptReport): string`. Pure, no I/O.
- Layout:

  ```md
  # Adapt report: orders
  2026-09-01 to 2026-09-30 · generated 2026-10-01T00:00:00.000Z · 3 findings (1 critical, 1 high, 1 low)

  ## Critical

  ### critical · `rug-pull` · tool `create_refund`
  <title>
  - <evidence.source> `<evidence.ref>`: <evidence.detail>
  Suggestion: <suggestion>
  Related: `<id>`

  ## Skipped
  - `mcp-oauth`: does not apply
  ```

- Urgency sections are omitted when empty. `Related` and `## Skipped` are omitted when empty.
- No findings renders the header plus `No findings.`.
- Backticks inside model-written text are kept, but text is never interpreted as HTML: `<` and `>` are escaped. That stops a poisoned tool description from injecting markup into the report.

## Definition of done

- [ ] Tests written first (TDD) and passing, using inline snapshots of small reports built with `aFinding()` / `reportWith(...findings)` helpers
- [ ] An empty report renders `No findings.` and no urgency sections
- [ ] A finding whose title contains `<IMPORTANT>` renders it escaped
- [ ] Every urgency appears in order `critical`, `high`, `medium`, `low`
- [ ] Typecheck, lint and tests pass
