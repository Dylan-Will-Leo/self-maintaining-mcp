import { escapeHtml, renderDeadLetters, renderFindingCount, renderSkipped, renderUrgencySections } from '../shared/index.js';
import type { AdaptReport } from './adapt-report.js';

export function renderReport(report: AdaptReport): string {
  const overrides = report.overrides.map((o) => `- \`${o.key}\`: \`${escapeHtml(o.defaultValue)}\` → \`${escapeHtml(o.value)}\``);

  return [
    [`# Adapt report: ${escapeHtml(report.server)}`, summary(report), ...costLine(report)].join('\n'),
    ...(overrides.length === 0 ? [] : [['## Settings overrides', ...overrides].join('\n')]),
    ...renderUrgencySections(report.findings),
    ...renderSkipped(report.skipped),
    ...renderDeadLetters(report.deadLetters),
  ]
    .join('\n\n')
    .concat('\n');
}

// Adapt calls are cheap, so cost shows to a hundredth of a cent. No line for a run that called no model.
function costLine({ cost }: AdaptReport): string[] {
  if (cost === undefined || cost.calls === 0) return [];
  const calls = `${cost.calls} ${cost.calls === 1 ? 'call' : 'calls'}`;
  const missing = cost.usageMissing === undefined ? '' : `, ${cost.usageMissing} with no usage reported`;
  if (cost.unpriced === true) return [`Model cost: unpriced, ${calls}, ${cost.inputTokens} input and ${cost.outputTokens} output tokens${missing}`];
  return [`Model cost: US$${cost.totalUsd.toFixed(4)}, ${calls}${missing}`];
}

function summary({ findings, window, generatedAt }: AdaptReport): string {
  return [`${window.from.slice(0, 10)} to ${window.to.slice(0, 10)}`, `generated ${generatedAt}`, renderFindingCount(findings)].join(' · ');
}
