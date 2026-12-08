import type { SpecReport } from '../../api/index.js';
import { renderFindingsSummary } from './findings-summary.js';
import type { TerminalOptions } from './terminal.js';

export function renderSpecSummary(report: SpecReport, context: { readonly reportPath: string }, options: TerminalOptions): string {
  const { title, before, after } = report.spec;
  const header = { command: 'spec', parts: [report.server, `${title} ${before} → ${after}`] };
  return renderFindingsSummary(
    { header, findings: report.findings, deadLetters: report.deadLetters, skipped: report.skipped.length, reportPath: context.reportPath },
    options,
  );
}
