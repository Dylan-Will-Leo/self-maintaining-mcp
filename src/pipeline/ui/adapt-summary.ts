import type { AdaptCost, AdaptReport } from '../../mcp/index.js';
import { renderFindingsSummary } from './findings-summary.js';
import type { TerminalOptions } from './terminal.js';

export type AdaptSummaryContext = {
  readonly command: 'adapt' | 'replay';
  readonly rulesOnly: boolean;
  readonly reportPath: string;
};

const formatCost = (cost: AdaptCost): string => (cost.unpriced === true ? 'unpriced' : `$${cost.totalUsd.toFixed(4)}`);

export function renderAdaptSummary(report: AdaptReport, context: AdaptSummaryContext, options: TerminalOptions): string {
  const window = `${report.window.from.slice(0, 10)} → ${report.window.to.slice(0, 10)}`;
  const header = [context.command, report.server, window, ...(context.rulesOnly ? ['rules only'] : [])].join(' · ');
  const cost = context.rulesOnly || report.cost === undefined ? undefined : formatCost(report.cost);
  return renderFindingsSummary(
    { header, findings: report.findings, deadLetters: report.deadLetters, skipped: report.skipped.length, reportPath: context.reportPath, ...(cost === undefined ? {} : { cost }) },
    options,
  );
}
