import { canonicalJson } from './canonical-json.js';
import type { Finding, Urgency } from './finding.js';

const URGENCY_RANK: Readonly<Record<Urgency, number>> = { critical: 0, high: 1, medium: 2, low: 3 };

export const mergeFindings = <F extends Finding>(findings: readonly F[]): F[] => withRelated(merge(findings).sort(byPriority));

function merge<F extends Finding>(findings: readonly F[]): F[] {
  const byId = new Map<string, F>();
  for (const finding of findings) {
    const existing = byId.get(finding.id);
    byId.set(finding.id, existing === undefined ? finding : mergePair(existing, finding));
  }
  return [...byId.values()];
}

function mergePair<F extends Finding>(a: F, b: F): F {
  const evidence = new Map([...a.evidence, ...b.evidence].map((e) => [canonicalJson(e), e]));
  return {
    ...a,
    urgency: URGENCY_RANK[b.urgency] < URGENCY_RANK[a.urgency] ? b.urgency : a.urgency,
    confidence: Math.max(a.confidence, b.confidence),
    evidence: [...evidence.values()],
  };
}

const withRelated = <F extends Finding>(findings: readonly F[]): F[] =>
  findings.map((finding) => ({
    ...finding,
    related: findings
      .filter((other) => other.id !== finding.id && other.target.kind === finding.target.kind && other.target.name === finding.target.name)
      .map((other) => other.id),
  }));

const byPriority = (a: Finding, b: Finding): number =>
  URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency] || b.confidence - a.confidence || compareStrings(a.id, b.id);

const compareStrings = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
