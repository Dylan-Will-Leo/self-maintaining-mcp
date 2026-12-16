import type { AdaptCost, AdaptReport } from '../../mcp/index.js';
import { type FindingsSummary, findingsSummary, renderFindingsSummary } from './findings-summary.js';
import type { TerminalOptions } from './terminal.js';

export type AdaptSummaryContext = {
  readonly command: 'adapt' | 'replay';
  readonly rulesOnly: boolean;
  readonly reportPath: string;
};

const formatCost = (cost: AdaptCost): string => (cost.unpriced === true ? 'unpriced' : `$${cost.totalUsd.toFixed(4)}`);

export function adaptSummary(report: AdaptReport, context: AdaptSummaryContext): FindingsSummary<AdaptReport['findings'][number]> {
  const window = `${report.window.from.slice(0, 10)} → ${report.window.to.slice(0, 10)}`;
  const header = { command: context.command, parts: [report.server, window], ...(context.rulesOnly ? { note: 'rules only' } : {}) };
  const cost = context.rulesOnly || report.cost === undefined ? undefined : formatCost(report.cost);
  return findingsSummary({ header, findings: report.findings, deadLetters: report.deadLetters, skipped: report.skipped.length, reportPath: context.reportPath, ...(cost === undefined ? {} : { cost }) });
}

export const renderAdaptSummary = (report: AdaptReport, context: AdaptSummaryContext, options: TerminalOptions): string => renderFindingsSummary(adaptSummary(report, context), options);
