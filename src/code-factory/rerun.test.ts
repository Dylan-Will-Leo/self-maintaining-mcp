import { describe, expect, it } from 'vitest';
import { loadReportFixture } from '../../test/fixtures.js';
import type { Finding } from '../shared/index.js';
import { buildWorkItems } from './intake.js';
import { compareRerun } from './rerun.js';

const looseSchema = await loadReportFixture('loose-schema');
const [workItem] = buildWorkItems([looseSchema]).workItems;
if (workItem === undefined) expect.fail('reports/loose-schema.json gives no work item');
const [toolSchema] = workItem.findings;
if (toolSchema === undefined) expect.fail('the loose-schema work item has no finding');

const aFinding = (overrides: Partial<Finding> = {}): Finding => ({ ...toolSchema, ...overrides });

const logsOnly = aFinding({
  id: 'logs0000000000aa',
  analyser: 'unused-tools',
  evidence: [{ source: 'logs', ref: 'list_orders', detail: 'no calls in the window' }],
});

describe('compareRerun', () => {
  it('compareRerun_findingGone_leavesNothing', () => {
    expect(compareRerun(workItem, [])).toEqual({ analysers: ['tool-schema'], remaining: [], toConfirm: [] });
  });

  it.each([
    ['SameFinding', toolSchema],
    ['NewFindingOnTarget', aFinding({ id: 'new0000000000000', title: 'list_orders has 1 schema problem' })],
  ])('compareRerun_%s_isRemaining', (_, finding) => {
    expect(compareRerun(workItem, [finding]).remaining).toEqual([finding.id]);
  });

  it('compareRerun_findingOnOtherTarget_isIgnored', () => {
    expect(compareRerun(workItem, [aFinding({ id: 'other00000000000', target: { kind: 'tool', name: 'get_order' } })]).remaining).toEqual([]);
  });

  it('compareRerun_logsOnlyFindingStillReported_isExemptAndToConfirm', () => {
    const logsWorkItem = { ...workItem, findings: [logsOnly] };

    expect(compareRerun(logsWorkItem, [logsOnly])).toEqual({ analysers: ['unused-tools'], remaining: [], toConfirm: [logsOnly.id] });
  });

  it('compareRerun_logsOnlyFindingGone_leavesNothingToConfirm', () => {
    expect(compareRerun({ ...workItem, findings: [logsOnly] }, [])).toEqual({ analysers: ['unused-tools'], remaining: [], toConfirm: [] });
  });

  it('compareRerun_logsAndToolsEvidence_isNotExempt', () => {
    const mixed = aFinding({ evidence: [...toolSchema.evidence, ...logsOnly.evidence] });

    expect(compareRerun({ ...workItem, findings: [mixed] }, [mixed])).toEqual({ analysers: ['tool-schema'], remaining: [mixed.id], toConfirm: [] });
  });
});
