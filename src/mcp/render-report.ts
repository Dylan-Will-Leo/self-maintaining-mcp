import { escapeHtml, renderDeadLetters, renderFindingCount, renderSkipped, renderUrgencySections } from '../shared/index.js';
import type { AdaptReport } from './adapt-report.js';

export function renderReport(report: AdaptReport): string {
  const overrides = report.overrides.map((o) => `- \`${o.key}\`: \`${escapeHtml(o.defaultValue)}\` → \`${escapeHtml(o.value)}\``);

  return [
    [`# Adapt report: ${escapeHtml(report.server)}`, summary(report)].join('\n'),
    ...(overrides.length === 0 ? [] : [['## Settings overrides', ...overrides].join('\n')]),
    ...renderUrgencySections(report.findings),
    ...renderSkipped(report.skipped),
    ...renderDeadLetters(report.deadLetters),
  ]
    .join('\n\n')
    .concat('\n');
}

function summary({ findings, window, generatedAt }: AdaptReport): string {
  return [`${window.from.slice(0, 10)} to ${window.to.slice(0, 10)}`, `generated ${generatedAt}`, renderFindingCount(findings)].join(' · ');
}
