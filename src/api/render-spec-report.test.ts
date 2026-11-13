import { describe, expect, it } from 'vitest';
import { renderSpecReport } from './render-spec-report.js';
import type { SpecReport } from './spec-report.js';

const aReport = (overrides: Partial<SpecReport> = {}): SpecReport => ({
  server: 'orders',
  generatedAt: '2026-11-09T10:00:00.000Z',
  spec: { title: 'Orders API', before: '1.0.0', after: '2.0.0' },
  findings: [],
  skipped: [],
  deadLetters: [],
  ...overrides,
});

const aFinding = (overrides: Partial<SpecReport['findings'][number]> = {}): SpecReport['findings'][number] => ({
  id: 'f-1',
  analyser: 'breaking-requests',
  category: 'compatibility',
  urgency: 'critical',
  confidence: 0.9,
  target: { kind: 'operation', name: 'createRefund' },
  title: 'Body field `reason` is now required. `create_refund` doesn\'t send it.',
  evidence: [
    {
      source: 'spec',
      ref: '/paths/~1orders~1{orderId}~1refunds/post/requestBody/content/application~1json/schema/required',
      detail: '`["amountCents"]` → `["amountCents","reason"]`',
    },
    { source: 'config', ref: 'api-bindings.yaml', detail: '`create_refund` calls `createRefund`' },
  ],
  suggestion: 'add a required `reason` parameter to `create_refund` and pass it through.',
  method: 'rules',
  related: [],
  ...overrides,
});

describe('renderSpecReport', () => {
  it('renderSpecReport_emptyReport_rendersHeadingSummaryAndNoFindings', () => {
    expect(renderSpecReport(aReport())).toBe(
      [
        '# Spec report: orders',
        'Orders API 1.0.0 → 2.0.0 · generated 2026-11-09T10:00:00.000Z · 0 findings',
        '',
        'No findings.',
        '',
      ].join('\n'),
    );
  });

  it('renderSpecReport_createRefundFinding_rendersAsThePlanShows', () => {
    const output = renderSpecReport(aReport({ findings: [aFinding()] }));

    expect(output).toBe(
      [
        '# Spec report: orders',
        'Orders API 1.0.0 → 2.0.0 · generated 2026-11-09T10:00:00.000Z · 1 finding (1 critical)',
        '',
        '## Critical',
        '',
        '### critical · `breaking-requests` · operation `createRefund`',
        "Body field `reason` is now required. `create_refund` doesn't send it.",
        '- spec `/paths/~1orders~1{orderId}~1refunds/post/requestBody/content/application~1json/schema/required`: `["amountCents"]` → `["amountCents","reason"]`',
        '- config `api-bindings.yaml`: `create_refund` calls `createRefund`',
        'Suggestion: add a required `reason` parameter to `create_refund` and pass it through.',
        '',
      ].join('\n'),
    );
  });

  it('renderSpecReport_findingsOfSeveralUrgencies_groupsThemByUrgencyWithCounts', () => {
    const output = renderSpecReport(
      aReport({
        findings: [
          aFinding({ id: 'a', urgency: 'low', analyser: 'new-fields', category: 'coverage' }),
          aFinding({ id: 'b', urgency: 'critical' }),
          aFinding({ id: 'c', urgency: 'low', analyser: 'new-operations', category: 'coverage' }),
        ],
      }),
    );

    expect(output).toContain('3 findings (1 critical, 2 low)');
    expect(output.indexOf('## Critical')).toBeLessThan(output.indexOf('## Low'));
    expect(output).not.toContain('## High');
  });

  it('renderSpecReport_relatedFindings_listsTheirIds', () => {
    expect(renderSpecReport(aReport({ findings: [aFinding({ related: ['f-2'] })] }))).toContain('Related: `f-2`');
  });

  it('renderSpecReport_scriptInTitle_isEscaped', () => {
    const output = renderSpecReport(aReport({ findings: [aFinding({ title: '<script>alert(1)</script>' })] }));

    expect(output).not.toContain('<script>');
    expect(output).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('renderSpecReport_markupInServerAndSpecTitle_isEscaped', () => {
    const output = renderSpecReport(aReport({ server: '<b>x</b>', spec: { title: '<i>T</i>', before: '<1>', after: '<2>' } }));

    expect(output).not.toMatch(/<[bi1-2]>/);
    expect(output).toContain('# Spec report: &lt;b&gt;x&lt;/b&gt;');
  });

  it('renderSpecReport_skippedAndDeadLetters_listsThemAfterTheFindings', () => {
    const output = renderSpecReport(
      aReport({
        skipped: [{ analyser: 'auth-changes', reason: 'does not apply <x>' }],
        deadLetters: [{ analyser: 'renamed-operations', method: 'model', id: 'dl-1', reason: 'timeout' }],
      }),
    );

    expect(output).toContain('## Skipped\n- `auth-changes`: does not apply &lt;x&gt;');
    expect(output).toContain('## Dead letters\n- `renamed-operations` · model · `dl-1`: model findings are missing. Reason: timeout');
    expect(output.indexOf('No findings.')).toBeLessThan(output.indexOf('## Skipped'));
    expect(output.indexOf('## Skipped')).toBeLessThan(output.indexOf('## Dead letters'));
  });

  it('renderSpecReport_report_isNotMutated', () => {
    const report = aReport({ findings: [aFinding()] });
    const copy = structuredClone(report);

    renderSpecReport(report);

    expect(report).toEqual(copy);
  });
});
