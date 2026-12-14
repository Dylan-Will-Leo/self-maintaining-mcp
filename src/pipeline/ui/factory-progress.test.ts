import { describe, expect, it } from 'vitest';
import { type FactoryRunFixture, loadFactoryRunFixture } from '../../../test/fixtures.js';
import type { Trace } from '../../code-factory/index.js';
import { applyTrace, type FactoryProgress, finishFactoryProgress, startFactoryProgress } from './factory-progress.js';
import { renderFactoryProgress } from './render-factory-progress.js';

const PLAIN = { colour: false, width: 120 };
const ELAPSED_MS = 41_000;

const looseSchema = await loadFactoryRunFixture('loose-schema');
const requiredField = await loadFactoryRunFixture('required-field');

const started = ({ run }: FactoryRunFixture, dryRun = true): FactoryProgress => startFactoryProgress({ server: run.server, workItems: run.workItems, dryRun });

const after = (fixture: FactoryRunFixture, count: number): FactoryProgress => fixture.traces.slice(0, count).reduce(applyTrace, started(fixture));

const finished = (fixture: FactoryRunFixture): FactoryProgress => finishFactoryProgress(after(fixture, fixture.traces.length), fixture.run, ELAPSED_MS);

const stepIndex = (fixture: FactoryRunFixture, step: string, nth = 0): number =>
  fixture.traces.reduce<number[]>((found, trace, i) => (trace.step === step ? [...found, i] : found), [])[nth] ?? -1;

const replace = (trace: Trace, change: Partial<Trace>): Trace => ({ ...trace, ...change });

describe('applyTrace', () => {
  it('applyTrace_looseSchemaRun_marksEachStepAsItsTraceArrives', () => {
    const marks = looseSchema.traces.map((_, i) => {
      const [item] = after(looseSchema, i + 1).workItems;
      return { status: item?.status, steps: item?.steps };
    });

    expect(marks).toEqual([
      { status: 'running', steps: { tester: 'running', review: [] } },
      { status: 'running', steps: { tester: 'passed', specialist: 'running', review: [] } },
      { status: 'running', steps: { tester: 'passed', specialist: 'passed', checks: 'running', review: [] } },
      { status: 'running', steps: { tester: 'passed', specialist: 'passed', checks: 'passed', review: ['running'] } },
      { status: 'running', steps: { tester: 'passed', specialist: 'passed', checks: 'passed', review: ['passed'] } },
      { status: 'committed', steps: { tester: 'passed', specialist: 'passed', checks: 'passed', review: ['passed'] } },
      { status: 'committed', steps: { tester: 'passed', specialist: 'passed', checks: 'passed', review: ['passed'] } },
    ]);
  });

  it('applyTrace_looseSchemaRun_takesTheCommitFromTheCommitTrace', () => {
    expect(after(looseSchema, looseSchema.traces.length).workItems[0]?.commit).toBe(looseSchema.run.outcomes[0]?.status === 'committed' ? looseSchema.run.outcomes[0].commit : '');
  });

  it('applyTrace_requiredFieldRunChangesRequested_runsTheSpecialistAgainAndKeepsEachReviewRound', () => {
    const afterFirstReview = after(requiredField, stepIndex(requiredField, 'review') + 1).workItems[0];
    const afterSecondReview = after(requiredField, stepIndex(requiredField, 'review', 1) + 1).workItems[0];

    expect(afterFirstReview?.steps).toEqual({ tester: 'passed', specialist: 'running', checks: 'passed', review: ['failed'] });
    expect(afterSecondReview?.steps).toEqual({ tester: 'passed', specialist: 'passed', checks: 'passed', review: ['failed', 'passed'] });
  });

  it('applyTrace_stepFails_marksTheWorkItemFailedAndStopsIt', () => {
    const verify = stepIndex(looseSchema, 'verify');
    const failedVerify = replace(looseSchema.traces[verify] as Trace, { result: 'failed' });

    const [item] = applyTrace(after(looseSchema, verify), failedVerify).workItems;

    expect(item).toEqual(expect.objectContaining({ status: 'failed', steps: { tester: 'passed', specialist: 'passed', checks: 'failed', review: [] } }));
  });

  it('applyTrace_specialistNeedsPerson_marksTheWorkItemForAPerson', () => {
    const change = stepIndex(looseSchema, 'change');
    const needsPerson = replace(looseSchema.traces[change] as Trace, { result: 'needs-person' });

    const [item] = applyTrace(after(looseSchema, change), needsPerson).workItems;

    expect(item).toEqual(expect.objectContaining({ status: 'needs-person', steps: { tester: 'passed', specialist: 'needs-person', review: [] } }));
  });

  it('applyTrace_traceForAWorkItemNotInTheIntake_addsItAsAFollowUp', () => {
    const write = replace(looseSchema.traces[1] as Trace, { workItem: 'f0110w0up0000000' });

    const progress = applyTrace(after(looseSchema, 1), write);

    expect(progress.workItems.map(({ id, status }) => ({ id, status }))).toEqual([
      { id: looseSchema.run.workItems[0]?.id, status: 'waiting' },
      { id: 'f0110w0up0000000', status: 'running' },
    ]);
  });

  it('applyTrace_returnsANewStateAndLeavesTheOldOneUnchanged', () => {
    const before = after(looseSchema, 1);
    const copy = structuredClone(before);

    applyTrace(before, looseSchema.traces[1] as Trace);

    expect(before).toEqual(copy);
  });
});

describe('renderFactoryProgress', () => {
  it('renderFactoryProgress_looseSchemaAfterIntake_showsTheTesterRunning', () => {
    expect(renderFactoryProgress(after(looseSchema, 1), PLAIN)).toBe(
      ['factory · orders · 1 work item · dry run', '', '  list_orders  tool-design  tester ◌  running'].join('\n'),
    );
  });

  it('renderFactoryProgress_looseSchemaAfterTheChange_showsTheChecksRunning', () => {
    expect(renderFactoryProgress(after(looseSchema, stepIndex(looseSchema, 'change') + 1), PLAIN)).toBe(
      ['factory · orders · 1 work item · dry run', '', '  list_orders  tool-design  tester ✓  specialist ✓  checks ◌  running'].join('\n'),
    );
  });

  it('renderFactoryProgress_looseSchemaFinished_showsTheCommitTotalsAndPullRequest', () => {
    expect(renderFactoryProgress(finished(looseSchema), PLAIN)).toBe(
      [
        'factory · orders · 1 work item · dry run',
        '',
        '  list_orders  tool-design  tester ✓  specialist ✓  checks ✓  review ✓  committed 6199c1f',
        '',
        '  1 committed · 0 for a person · $0.000 · 41 s',
        '  → https://github.example/fake-org/orders-mcp/pull/1',
      ].join('\n'),
    );
  });

  it('renderFactoryProgress_requiredFieldFinished_showsBothReviewRounds', () => {
    expect(renderFactoryProgress(finished(requiredField), PLAIN)).toContain('  createRefund  api-compatibility  tester ✓  specialist ✓  checks ✓  review ✗ → ✓  committed 5b5e098');
  });

  it('renderFactoryProgress_dryRunWithoutAPullRequest_showsTheBranch', () => {
    const run = { ...looseSchema.run, pullRequest: `dry-run:${looseSchema.run.branch}` };

    expect(renderFactoryProgress(finishFactoryProgress(after(looseSchema, looseSchema.traces.length), run, ELAPSED_MS), PLAIN)).toContain(`  → ${looseSchema.run.branch}`);
  });

  it('renderFactoryProgress_workItemLeftForAPerson_showsTheReasonOnTheNextLine', () => {
    const [workItem] = looseSchema.run.workItems;
    const run = { ...looseSchema.run, outcomes: [{ workItem: workItem?.id ?? '', status: 'needs-person' as const, reason: 'the API now needs OAuth' }] };

    const lines = renderFactoryProgress(finishFactoryProgress(after(looseSchema, 3), run, ELAPSED_MS), PLAIN).split('\n');

    expect(lines.slice(2, 4)).toEqual(['  list_orders  tool-design  tester ✓  specialist ✓  for a person', '    ↳ the API now needs OAuth']);
    expect(lines).toContain('  0 committed · 1 for a person · $0.000 · 41 s');
  });

  it('renderFactoryProgress_deadLetteredWorkItem_showsWhichAgentFailedAndCountsItFailed', () => {
    const [workItem] = looseSchema.run.workItems;
    const deadLettered = { workItem: workItem?.id ?? '', status: 'dead-lettered' as const, agent: 'tester' as const, step: 'verify', deadLetter: 'dl-1', reason: 'npm test failed' };
    const run = { ...looseSchema.run, outcomes: [deadLettered] };

    const text = renderFactoryProgress(finishFactoryProgress(after(looseSchema, 3), run, ELAPSED_MS), PLAIN);

    expect(text).toContain('    ↳ tester failed at verify: npm test failed');
    expect(text).toContain('  0 committed · 0 for a person · 1 failed · $0.000 · 41 s');
  });

  it('renderFactoryProgress_narrowTerminal_cutsTheReasonToTheWidth', () => {
    const [workItem] = looseSchema.run.workItems;
    const run = { ...looseSchema.run, outcomes: [{ workItem: workItem?.id ?? '', status: 'not-attempted' as const, reason: 'x'.repeat(200) }] };

    const reason = renderFactoryProgress(finishFactoryProgress(started(looseSchema), run, ELAPSED_MS), { colour: false, width: 40 })
      .split('\n')
      .find((line) => line.includes('↳'));

    expect(reason).toHaveLength(40);
  });

  it('renderFactoryProgress_withColour_coloursTheMarks', () => {
    const text = renderFactoryProgress(finished(looseSchema), { colour: true, width: 120 });

    expect(text).toContain('\u001b[32m✓');
  });
});
