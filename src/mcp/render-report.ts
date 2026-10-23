import type { AdaptReport, Failure } from './adapt-report.js';
import type { Finding, Urgency } from './finding.js';

const URGENCIES: readonly Urgency[] = ['critical', 'high', 'medium', 'low'];

export function renderReport(report: AdaptReport): string {
  const sections = URGENCIES.flatMap((urgency) => {
    const findings = report.findings.filter((f) => f.urgency === urgency);
    return findings.length === 0 ? [] : [[`## ${capitalise(urgency)}`, ...findings.map(renderFinding)].join('\n\n')];
  });
  const notApplicable = report.notApplicable.map((n) => `- \`${n.analyser}\``);
  const failed = report.failed.map(renderFailure);

  return [
    [`# Adapt report: ${escapeHtml(report.server)}`, summary(report)].join('\n'),
    ...(sections.length === 0 ? ['No findings.'] : sections),
    ...(notApplicable.length === 0 ? [] : [['## Not applicable', ...notApplicable].join('\n')]),
    ...(failed.length === 0 ? [] : [['## Failed', ...failed].join('\n')]),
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

function renderFailure(failure: Failure): string {
  const missing =
    failure.method === 'rules'
      ? 'rule findings are missing'
      : `model findings are missing, dead letter \`${escapeHtml(failure.deadLetter)}\``;
  return `- \`${failure.analyser}\` · ${failure.method}: ${missing}. Reason: ${escapeHtml(failure.reason)}`;
}

const capitalise = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

// Model-written text can carry markup (a poisoned tool description), so it is never rendered as HTML.
const escapeHtml = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
