import type { SpecReport } from '../../api/index.js';
import { type FindingsSummary, findingsSummary, renderFindingsSummary } from './findings-summary.js';
import type { TerminalOptions } from './terminal.js';

export type SpecSummaryContext = { readonly reportPath: string };

export function specSummary(report: SpecReport, context: SpecSummaryContext): FindingsSummary<SpecReport['findings'][number]> {
  const { title, before, after } = report.spec;
  const header = { command: 'spec', parts: [report.server, `${title} ${before} → ${after}`] };
  return findingsSummary({ header, findings: report.findings, deadLetters: report.deadLetters, skipped: report.skipped.length, reportPath: context.reportPath });
}

export const renderSpecSummary = (report: SpecReport, context: SpecSummaryContext, options: TerminalOptions): string => renderFindingsSummary(specSummary(report, context), options);
