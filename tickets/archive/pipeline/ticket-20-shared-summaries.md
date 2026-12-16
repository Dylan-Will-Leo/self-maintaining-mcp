# One summary for the terminal and the page

Branch: `feature/web-ui--shared-summaries`, from `epic/web-ui`. Step 5 of the [web UI plan](../../../plans/PIPELINE/WEB-UI.md). Depends on [the report pages](ticket-17-report-pages.md), and starts once `epic/cli-ui` [ticket 10](ticket-10-terminal-summaries.md) is in `main` and `main` is merged into `epic/web-ui`.

## What is the problem we are trying to solve?

The terminal summary and the report page each decide how to sort findings, what to total and how to show cost. Change one, such as how an unpriced run reads, and the other still shows the old way. A person who reads both sees two answers.

## Who is impacted?

Anyone who uses both the CLI and the web UI, and whoever changes either.

## What is the proposed solution?

Both show the same summary, built once from the report: the same header, the same findings in the same order, the same totals and cost. Only the look differs.

## Technical approach

- Split each renderer in `src/pipeline/ui/` into a builder and a renderer. `adaptSummary(report, context) → FindingsSummary` and `specSummary(report, context) → FindingsSummary` are pure and colourless. `renderFindingsSummary(summary, options)` stays the terminal renderer. Do the same for `collect`.
- `renderFindingsSummaryHtml(summary)` in `src/pipeline/web/pages/` renders the same model. The report page's summary block from ticket 17 uses it.
- The terminal's limit of 10 findings stays a terminal choice. The page shows them all below the summary.
- `FindingsSummary` is generic over its finding type, so the page keeps each full finding in the builder's order. The model also carries `counts`, so neither renderer counts for itself.
- A report doesn't record `--rules-only`; the page treats a report with no model call as rules only.
- Output in the terminal doesn't change: the existing snapshots in `src/pipeline/ui/summaries.test.ts` pass unchanged.

## Definition of done

- [x] Tests written first (TDD) and passing: `adaptSummary` and `specSummary` on fixture reports, including an unpriced cost and a rules-only run
- [x] A test that the terminal summary and the page show the same findings, in the same order, with the same totals and cost, for each report fixture
- [x] The terminal summary snapshots pass unchanged
- [x] Typecheck, lint, build and the relevant tests pass
- [x] The CLI UI and web UI plans both name the builders as the one place a summary is decided
