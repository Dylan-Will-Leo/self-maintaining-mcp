import { describe, expect, it } from 'vitest';
import { ApiAnalyserNameSchema, FindingSchema, RuleFindingSchema } from './finding.js';

const anApiRuleFinding = () => ({
  id: 'f-1',
  analyser: 'breaking-requests',
  category: 'compatibility',
  urgency: 'critical',
  confidence: 0.9,
  target: { kind: 'operation', name: 'createRefund' },
  title: 'Body field `reason` is now required.',
  evidence: [{ source: 'spec', ref: '/paths/~1refunds/post', detail: '["amountCents"] → ["amountCents","reason"]' }],
  suggestion: 'Add a required `reason` parameter to `create_refund`.',
  related: [],
});

describe('API findings', () => {
  it('parses a finding on an operation with spec evidence', () => {
    expect(RuleFindingSchema.safeParse(anApiRuleFinding()).success).toBe(true);
    expect(FindingSchema.safeParse({ ...anApiRuleFinding(), method: 'rules' }).success).toBe(true);
  });

  it('accepts the coverage category and probe, traffic and changelog evidence', () => {
    for (const source of ['probe', 'traffic', 'changelog']) {
      const finding = { ...anApiRuleFinding(), category: 'coverage', evidence: [{ source, ref: 'r', detail: 'd' }] };
      expect(RuleFindingSchema.safeParse(finding).success).toBe(true);
    }
  });

  it('rejects an MCP analyser name', () => {
    expect(RuleFindingSchema.safeParse({ ...anApiRuleFinding(), analyser: 'unused-tools' }).success).toBe(false);
  });

  it('lists the compatibility and coverage analysers of the plan', () => {
    expect(ApiAnalyserNameSchema.options).toEqual([
      'removed-operations',
      'breaking-requests',
      'breaking-responses',
      'auth-changes',
      'deprecated-operations',
      'renamed-operations',
      'spec-drift',
      'deprecation-headers',
      'changelog-review',
      'new-operations',
      'new-fields',
      'undocumented-operations',
    ]);
  });
});
