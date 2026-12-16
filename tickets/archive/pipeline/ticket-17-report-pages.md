# Report, run and dead letter pages

Branch: `feature/web-ui--report-pages`, from `epic/web-ui`. Step 2 of the [web UI plan](../../../plans/PIPELINE/WEB-UI.md). Depends on [the `ui` command](ticket-16-ui-command.md).

## What is the problem we are trying to solve?

The server folder list says how many findings there are, not what they are. To read a finding's evidence, see why a work item was left for a person, or find a dead letter's ID to replay, a person still opens files by hand.

## Who is impacted?

Whoever triages findings and decides what goes to the code factory.

## What is the proposed solution?

Three pages, linked from the server folder list:

- **A server folder:** its reports, newest first, its code factory runs and its dead letters.
- **A report:** header and totals, then every finding grouped by urgency with its analyser, target, evidence and suggestion, then skipped analysers, dead letters and cost. Adapt and spec reports both.
- **A run:** each work item with its specialist, status, reason, commit, and the branch, PR and cost.

Each dead letter shows the `replay` command line for it, ready to copy.

## Technical approach

- Routes in `src/pipeline/web/server.ts`: `/servers/<name>`, `/servers/<name>/reports/<file>`, `/servers/<name>/runs/<id>`. `<name>` must be a folder the list found and `<file>` a file in its `reports/`, or `404`.
- Reports parse with `AdaptReportSchema` and `SpecReportSchema`, dead letters with `DeadLetterSchema` line by line, as `replay` reads them. A file that fails its schema shows the zod error on the page, not a `500`.
- Runs parse with `CodeFactoryRunSchema` from the code factory's entry point, added by [code factory ticket 27](../code-factory/ticket-27-findings-in-flight.md). The run page lists its `skipped` findings too.
- Page renderers are pure: `renderServerPage`, `renderReportPage`, `renderRunPage` in `src/pipeline/web/pages/`, tested as inline snapshots on the report fixtures under `fixtures/reports/`.
- A dead letter line that fails `DeadLetterSchema` is shown with its error, and the rest still show. Only an adapt dead letter, which has a window, gets a `replay` line.
- A pull request that isn't an `http(s)` URL is shown as text, never as a link.
- The report page's summary block is written here and replaced by the shared summary in [ticket 20](../../pipeline/ticket-20-shared-summaries.md).

## Definition of done

- [x] Tests written first (TDD) and passing: each page on fixture reports, a fixture run and a fixture `dead-letters.jsonl`
- [x] A report with no findings shows "no findings", not an empty list
- [x] A report that fails its schema shows the error; an unknown server, report or run is `404`
- [x] Typecheck, lint, build and the relevant tests pass
