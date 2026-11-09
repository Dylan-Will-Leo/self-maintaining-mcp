import type { Urgency } from '../shared/index.js';
import type { AdaptReport, ReportDeadLetter } from './adapt-report.js';
import type { Finding } from './finding.js';

const URGENCIES: readonly Urgency[] = ['critical', 'high', 'medium', 'low'];

export function renderReport(report: AdaptReport): string {
  const sections = URGENCIES.flatMap((urgency) => {
    const findings = report.findings.filter((f) => f.urgency === urgency);
    return findings.length === 0 ? [] : [[`## ${capitalise(urgency)}`, ...findings.map(renderFinding)].join('\n\n')];
  });
  const skipped = report.skipped.map((s) => `- \`${s.analyser}\`: ${escapeHtml(s.reason)}`);
  const deadLetters = report.deadLetters.map(renderDeadLetter);
  const overrides = report.overrides.map((o) => `- \`${o.key}\`: \`${escapeHtml(o.defaultValue)}\` → \`${escapeHtml(o.value)}\``);

  return [
    [`# Adapt report: ${escapeHtml(report.server)}`, summary(report)].join('\n'),
    ...(overrides.length === 0 ? [] : [['## Settings overrides', ...overrides].join('\n')]),
    ...(sections.length === 0 ? ['No findings.'] : sections),
    ...(skipped.length === 0 ? [] : [['## Skipped', ...skipped].join('\n')]),
    ...(deadLetters.length === 0 ? [] : [['## Dead letters', ...deadLetters].join('\n')]),
  ]
    .join('\n\n')
    .concat('\n');
}

function summary(report: AdaptReport): string {
  const { findings, window, generatedAt } = report;
  const counts = URGENCIES.flatMap((urgency) => {
    const count = findings.filter((f) => f.urgency === urgency).length;
    return count === 0 ? [] : [`${count} ${urgency}`];
  });
  const total = `${findings.length} ${findings.length === 1 ? 'finding' : 'findings'}`;
  return [
    `${window.from.slice(0, 10)} to ${window.to.slice(0, 10)}`,
    `generated ${generatedAt}`,
    counts.length === 0 ? total : `${total} (${counts.join(', ')})`,
  ].join(' · ');
}

function renderFinding(finding: Finding): string {
  return [
    `### ${finding.urgency} · \`${finding.analyser}\` · ${finding.target.kind} \`${escapeHtml(finding.target.name)}\``,
    escapeHtml(finding.title),
    ...finding.evidence.map((e) => `- ${e.source} \`${escapeHtml(e.ref)}\`: ${escapeHtml(e.detail)}`),
    `Suggestion: ${escapeHtml(finding.suggestion)}`,
    ...(finding.related.length === 0
      ? []
      : [`Related: ${finding.related.map((id) => `\`${escapeHtml(id)}\``).join(', ')}`]),
  ].join('\n');
}

function renderDeadLetter({ analyser, method, id, reason }: ReportDeadLetter): string {
  const missing = method === 'rules' ? 'rule findings are missing' : 'model findings are missing';
  return `- \`${analyser}\` · ${method} · \`${escapeHtml(id)}\`: ${missing}. Reason: ${escapeHtml(reason)}`;
}

const capitalise = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

// Model-written text can carry markup (a poisoned tool description), so it is never rendered as HTML.
const escapeHtml = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
