# `renderSpecReport`

Branch: `feature/api-phase-1--render-spec-report`, from `epic/api-phase-1`. Phase 1, ticket 16 of 24. Depends on [`runSpecAgent`](ticket-15-run-spec-agent.md).

## What is the problem we are trying to solve?

A spec report is JSON. A maintainer reviewing an API change, or a PR description written by `CODE-FACTORY`, needs it as Markdown in the same format as the adapt report.

## Who is impacted?

MCP server maintainers, and `CODE-FACTORY`, which quotes findings in PR descriptions.

## What is the proposed solution?

Render a spec report as Markdown: findings grouped by urgency, then skipped analysers, then dead letters, using the same finding format as `renderReport`.

## Technical approach

- Move the parts of `src/mcp/render-report.ts` that don't depend on the report type to `src/shared/render-findings.ts`: `renderFinding`, the urgency sections, `renderDeadLetter` and `escapeHtml`. `renderReport` uses them and its output doesn't change.
- `src/api/render-spec-report.ts` exports `renderSpecReport(report)`:
  - Heading: `# Spec report: <server>`.
  - Summary line: `<title> <before> → <after> · generated <generatedAt> · <n> findings (<counts>)`.
  - Then the shared sections. `No findings.` when there are none.
- Spec text is company-written and can carry markup, so every interpolated string is escaped, as in `renderReport`.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] The plan's example `createRefund` finding renders exactly as the plan shows
- [ ] An empty report renders the heading, summary and `No findings.`
- [ ] A `<script>` in a finding title is escaped
- [ ] Every `renderReport` test and snapshot passes unchanged
- [ ] Typecheck, lint and tests pass
