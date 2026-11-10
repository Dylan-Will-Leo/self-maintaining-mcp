import type { Finding, Urgency } from './finding.js';

const URGENCIES: readonly Urgency[] = ['critical', 'high', 'medium', 'low'];

type ReportDeadLetter = { readonly analyser: string; readonly method: 'rules' | 'model'; readonly id: string; readonly reason: string };
type SkippedAnalyser = { readonly analyser: string; readonly reason: string };

// Spec and model text can carry markup (a poisoned description), so it is never rendered as HTML.
export const escapeHtml = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

const capitalise = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

export function renderFinding(finding: Finding): string {
  return [
    `### ${finding.urgency} · \`${finding.analyser}\` · ${finding.target.kind} \`${escapeHtml(finding.target.name)}\``,
    escapeHtml(finding.title),
    ...finding.evidence.map((e) => `- ${e.source} \`${escapeHtml(e.ref)}\`: ${escapeHtml(e.detail)}`),
    `Suggestion: ${escapeHtml(finding.suggestion)}`,
    ...(finding.related.length === 0 ? [] : [`Related: ${finding.related.map((id) => `\`${escapeHtml(id)}\``).join(', ')}`]),
  ].join('\n');
}

export function renderUrgencySections(findings: readonly Finding[]): string[] {
  const sections = URGENCIES.flatMap((urgency) => {
    const inUrgency = findings.filter((f) => f.urgency === urgency);
    return inUrgency.length === 0 ? [] : [[`## ${capitalise(urgency)}`, ...inUrgency.map(renderFinding)].join('\n\n')];
  });
  return sections.length === 0 ? ['No findings.'] : sections;
}

export function renderFindingCount(findings: readonly Finding[]): string {
  const counts = URGENCIES.flatMap((urgency) => {
    const count = findings.filter((f) => f.urgency === urgency).length;
    return count === 0 ? [] : [`${count} ${urgency}`];
  });
  const total = `${findings.length} ${findings.length === 1 ? 'finding' : 'findings'}`;
  return counts.length === 0 ? total : `${total} (${counts.join(', ')})`;
}

export function renderSkipped(skipped: readonly SkippedAnalyser[]): string[] {
  return skipped.length === 0 ? [] : [['## Skipped', ...skipped.map((s) => `- \`${s.analyser}\`: ${escapeHtml(s.reason)}`)].join('\n')];
}

export function renderDeadLetters(deadLetters: readonly ReportDeadLetter[]): string[] {
  return deadLetters.length === 0 ? [] : [['## Dead letters', ...deadLetters.map(renderDeadLetter)].join('\n')];
}

function renderDeadLetter({ analyser, method, id, reason }: ReportDeadLetter): string {
  const missing = method === 'rules' ? 'rule findings are missing' : 'model findings are missing';
  return `- \`${analyser}\` · ${method} · \`${escapeHtml(id)}\`: ${missing}. Reason: ${escapeHtml(reason)}`;
}
