import { escapeHtml, renderDeadLetters, renderFindingCount, renderSkipped, renderUrgencySections } from '../shared/index.js';
import type { SpecReport } from './spec-report.js';

export function renderSpecReport(report: SpecReport): string {
  return [
    [`# Spec report: ${escapeHtml(report.server)}`, summary(report)].join('\n'),
    ...renderUrgencySections(report.findings),
    ...renderSkipped(report.skipped),
    ...renderDeadLetters(report.deadLetters),
  ]
    .join('\n\n')
    .concat('\n');
}

function summary({ spec, generatedAt, findings }: SpecReport): string {
  const versions = `${escapeHtml(spec.title)} ${escapeHtml(spec.before)} → ${escapeHtml(spec.after)}`;
  return [versions, `generated ${generatedAt}`, renderFindingCount(findings)].join(' · ');
}
