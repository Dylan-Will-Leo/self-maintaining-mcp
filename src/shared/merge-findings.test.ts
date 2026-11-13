import { describe, expect, it } from 'vitest';
import type { Finding } from './finding.js';
import { mergeFindings } from './merge-findings.js';

const aFinding = (overrides: Partial<Finding> = {}): Finding => ({
  id: 'f-1',
  analyser: 'tool-schema',
  category: 'optimisation',
  urgency: 'low',
  confidence: 0.5,
  target: { kind: 'tool', name: 'get_order' },
  title: 'A finding.',
  evidence: [{ source: 'tools', ref: 'tools[0]', detail: 'one' }],
  suggestion: 'Fix it.',
  method: 'rules',
  related: [],
  ...overrides,
});

describe('mergeFindings', () => {
  it('returns no findings for no findings', () => {
    expect(mergeFindings([])).toEqual([]);
  });

  it('merges findings with the same id, keeping the highest urgency and confidence and the union of evidence', () => {
    const a = aFinding({ urgency: 'low', confidence: 0.5 });
    const b = aFinding({ urgency: 'high', confidence: 0.9, evidence: [{ source: 'logs', ref: 'l', detail: 'two' }] });
    const c = aFinding({ evidence: [...a.evidence] });

    const [merged, ...rest] = mergeFindings([a, b, c]);

    expect(rest).toEqual([]);
    expect(merged?.urgency).toBe('high');
    expect(merged?.confidence).toBe(0.9);
    expect(merged?.evidence).toEqual([...a.evidence, ...b.evidence]);
  });

  it('sorts by urgency, then confidence, then id', () => {
    const findings = [
      aFinding({ id: 'd', urgency: 'low', confidence: 0.9, target: { kind: 'tool', name: 'd' } }),
      aFinding({ id: 'c', urgency: 'critical', confidence: 0.1, target: { kind: 'tool', name: 'c' } }),
      aFinding({ id: 'b', urgency: 'low', confidence: 0.9, target: { kind: 'tool', name: 'b' } }),
      aFinding({ id: 'a', urgency: 'low', confidence: 0.95, target: { kind: 'tool', name: 'a' } }),
    ];

    expect(mergeFindings(findings).map((f) => f.id)).toEqual(['c', 'a', 'b', 'd']);
  });

  it('relates findings that share a target', () => {
    const one = aFinding({ id: 'one' });
    const two = aFinding({ id: 'two', analyser: 'tool-naming' });
    const other = aFinding({ id: 'other', target: { kind: 'tool', name: 'list_orders' } });

    const byId = new Map(mergeFindings([one, two, other]).map((f) => [f.id, f.related]));

    expect(byId.get('one')).toEqual(['two']);
    expect(byId.get('two')).toEqual(['one']);
    expect(byId.get('other')).toEqual([]);
  });

  it('does not change its input', () => {
    const input = [aFinding({ id: 'b' }), aFinding({ id: 'a', target: { kind: 'tool', name: 'x' } })];
    const copy = structuredClone(input);

    mergeFindings(input);

    expect(input).toEqual(copy);
  });

  it('merges API findings on operations', () => {
    const op = { kind: 'operation', name: 'createRefund' } as const;
    const a = aFinding({ id: 'x', analyser: 'breaking-requests', category: 'compatibility', target: op });
    const b = aFinding({ id: 'y', analyser: 'new-fields', category: 'coverage', target: op });

    expect(mergeFindings([a, b]).map((f) => f.related)).toEqual([['y'], ['x']]);
  });
});
