import { describe, expect, it } from 'vitest';
import { loadReportFixture, loadSpecReportFixture } from '../../test/fixtures.js';
import type { AdaptReport, Finding } from '../mcp/index.js';
import { buildWorkItems, InvalidReport } from './intake.js';

const looseSchema = await loadReportFixture('loose-schema');

const findingOf = (analyser: string): Finding => {
  const finding = looseSchema.findings.find((f) => f.analyser === analyser);
  if (finding === undefined) expect.fail(`reports/loose-schema.json has no ${analyser} finding`);
  return finding;
};

const aFinding = (overrides: Partial<Finding> = {}): Finding => ({ ...findingOf('tool-schema'), ...overrides });

const reportWith = (...findings: Finding[]): AdaptReport => ({ ...looseSchema, findings, deadLetters: [] });

describe('buildWorkItems', () => {
  it('buildWorkItems_healthyReport_returnsNothingToDo', async () => {
    expect(buildWorkItems([await loadReportFixture('healthy')])).toEqual({ workItems: [], needsPerson: [], skipped: [], deadLetters: [] });
  });

  it('buildWorkItems_skippedFinding_isNoWorkItemAndListedWithItsPullRequest', () => {
    const pullRequest = 'https://github.example/acme/orders-mcp/pull/1';
    const finding = findingOf('tool-schema');

    const { workItems, needsPerson, skipped } = buildWorkItems([looseSchema], { skip: new Map([[finding.id, { reason: 'in-flight', pullRequest }]]) });

    expect(workItems).toEqual([]);
    expect(needsPerson).toEqual([findingOf('rug-pull')]);
    expect(skipped).toEqual([{ finding, reason: 'in-flight', pullRequest }]);
  });

  it('buildWorkItems_looseSchemaReport_routesToolSchemaToToolDesignAndRugPullToPerson', () => {
    const { workItems, needsPerson } = buildWorkItems([looseSchema]);

    expect(workItems).toEqual([
      {
        id: expect.stringMatching(/^[0-9a-f]{16}$/),
        specialist: 'tool-design',
        target: { kind: 'tool', name: 'list_orders' },
        findings: [findingOf('tool-schema')],
        urgency: 'low',
      },
    ]);
    expect(needsPerson).toEqual([findingOf('rug-pull')]);
  });

  it.each([
    ['oneTarget', 'list_orders', 1],
    ['twoTargets', 'get_order', 2],
  ])('buildWorkItems_twoFindingsOn%s_gives%iWorkItems', (_, secondTarget, count) => {
    const report = reportWith(
      aFinding({ id: 'finding-a' }),
      aFinding({ id: 'finding-b', analyser: 'tool-naming', method: 'model', target: { kind: 'tool', name: secondTarget } }),
    );

    const { workItems } = buildWorkItems([report]);

    expect(workItems).toHaveLength(count);
    expect(workItems.flatMap((w) => w.findings.map((f) => f.id)).sort()).toEqual(['finding-a', 'finding-b']);
  });

  it('buildWorkItems_findingsOnOneTarget_takesHighestUrgencyAndSameIdInAnyOrder', () => {
    const low = aFinding({ id: 'finding-a', urgency: 'low' });
    const high = aFinding({ id: 'finding-b', urgency: 'high' });

    const [forward] = buildWorkItems([reportWith(low, high)]).workItems;
    const [backward] = buildWorkItems([reportWith(high, low)]).workItems;

    expect(forward?.urgency).toBe('high');
    expect(forward?.id).toBe(backward?.id);
  });

  it('buildWorkItems_severalTargets_sortsByUrgencyThenId', () => {
    const report = reportWith(
      aFinding({ id: 'low', urgency: 'low', target: { kind: 'tool', name: 'a' } }),
      aFinding({ id: 'critical', urgency: 'critical', target: { kind: 'tool', name: 'b' } }),
      aFinding({ id: 'medium-1', urgency: 'medium', target: { kind: 'tool', name: 'c' } }),
      aFinding({ id: 'medium-2', urgency: 'medium', target: { kind: 'tool', name: 'd' } }),
    );

    const { workItems } = buildWorkItems([report]);

    expect(workItems.map((w) => w.urgency)).toEqual(['critical', 'medium', 'medium', 'low']);
    const [first, second] = workItems.filter((w) => w.urgency === 'medium');
    expect((first?.id ?? '') < (second?.id ?? '')).toBe(true);
  });

  it('buildWorkItems_reportWithDeadLetters_listsThem', () => {
    const deadLetter = { analyser: 'tool-naming', method: 'model', id: 'dead-letter-1', reason: 'invalid output' } as const;

    expect(buildWorkItems([{ ...reportWith(), deadLetters: [deadLetter] }]).deadLetters).toEqual([deadLetter]);
  });

  it('buildWorkItems_invalidReport_throwsInvalidReportWithZodPath', () => {
    const invalid = { ...looseSchema, findings: [{ ...findingOf('tool-schema'), urgency: 'urgent' }] };

    expect(() => buildWorkItems([looseSchema, invalid])).toThrow(InvalidReport);
    expect(() => buildWorkItems([looseSchema, invalid])).toThrow(/reports\[1\].*findings\[0\]\.urgency/s);
  });

  it('buildWorkItems_specReport_routesItsFindingToApiCompatibility', async () => {
    const report = await loadSpecReportFixture('v2-removed-endpoint');

    expect(buildWorkItems([report])).toEqual({
      workItems: [{ id: expect.stringMatching(/^[0-9a-f]{16}$/), specialist: 'api-compatibility', target: { kind: 'operation', name: 'deleteOrder' }, findings: report.findings, urgency: 'critical' }],
      needsPerson: [],
      skipped: [],
      deadLetters: [],
    });
  });

  it('buildWorkItems_adaptAndSpecReports_routesBoth', async () => {
    const { workItems } = buildWorkItems([looseSchema, await loadSpecReportFixture('v2-required-field')]);

    expect(workItems.map((w) => w.specialist)).toEqual(['api-compatibility', 'tool-design']);
  });

  it('buildWorkItems_invalidSpecReport_throwsInvalidReportNamingIt', async () => {
    const report = { ...(await loadSpecReportFixture('v2-removed-endpoint')), findings: [{ analyser: 'removed-operations' }] };

    expect(() => buildWorkItems([looseSchema, report])).toThrow(/^reports\[1\]: .*findings/s);
  });
});
