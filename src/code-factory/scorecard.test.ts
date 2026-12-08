import { describe, expect, it } from 'vitest';
import { traceId, tracesOf } from '../../test/trace-fixtures.js';
import { renderScorecard, scoreAgents } from './scorecard.js';
import { type Trace, TraceSchema } from './trace.js';

const atSkill = (skill: number, traces: readonly Trace[]): Trace[] => traces.map((trace) => (trace.agent === 'tool-design' ? { ...trace, versions: { ...trace.versions, skill } } : trace));

const priced = (costUsd: number, traces: readonly Trace[]): Trace[] => traces.map((trace) => (trace.step === 'change' ? { ...trace, costUsd } : trace));

// A work item that never committed: its change step ended it.
const endedAt = (runId: string, result: 'needs-person' | 'failed'): Trace[] => [
  TraceSchema.parse({ id: traceId(runId, 'change'), run: runId, workItem: traceId(runId, 'work-item'), ts: '2026-11-01T00:00:00.000Z', agent: 'tool-design', step: 'change', versions: { skill: 2, lessons: 1, prompt: 5 }, toolCalls: [], result }),
];

describe('scoreAgents', () => {
  it('scoreAgents_workItemsOverTwoSkillVersions_countsEachStatusPerVersion', () => {
    const traces = [
      ...priced(0.4, atSkill(1, tracesOf({ run: 'run-a', lessons: 1, outcome: 'merged' }))),
      ...priced(0.2, atSkill(1, tracesOf({ run: 'run-b', lessons: 1, outcome: 'closed', reviews: [{ verdict: 'changes-requested', comments: ['Name it.'] }, { verdict: 'approved', comments: ['Fixed.'] }] }))),
      ...atSkill(2, tracesOf({ run: 'run-c', lessons: 1 })),
      ...endedAt('run-d', 'needs-person'),
      ...endedAt('run-e', 'failed'),
    ];

    const scores = scoreAgents(traces).filter((score) => score.agent === 'tool-design');

    expect(scores).toEqual([
      { agent: 'tool-design', skillVersion: 1, lessonsVersion: 1, workItems: 2, committed: 2, needsPerson: 0, deadLettered: 0, closed: 2, merged: 1, meanReviewRounds: 1.5, costPerCommittedUsd: expect.closeTo(0.3) },
      { agent: 'tool-design', skillVersion: 2, lessonsVersion: 1, workItems: 3, committed: 0, needsPerson: 1, deadLettered: 1, closed: 0, merged: 0, meanReviewRounds: 0 },
    ]);
  });

  it('scoreAgents_openPullRequest_countsCommittedNotMerged', () => {
    const commit = TraceSchema.parse({ id: traceId('run-o', 'commit'), run: 'run-o', workItem: traceId('run-o', 'work-item'), ts: '2026-11-01T00:00:00.000Z', agent: 'orchestrator', step: 'commit', versions: {}, toolCalls: [], commit: 'c1', result: 'passed' });

    const [score] = scoreAgents([...tracesOf({ run: 'run-o', lessons: 1 }), commit]).filter((s) => s.agent === 'tool-design');

    expect(score).toEqual(expect.objectContaining({ committed: 1, closed: 0, merged: 0 }));
  });

  it('scoreAgents_reviewer_scoresTheWorkItemsItReviewed', () => {
    const scores = scoreAgents(tracesOf({ run: 'run-a', lessons: 1, outcome: 'merged' }));

    expect(scores.map((score) => score.agent)).toEqual(['reviewer', 'tool-design']);
  });

  it('scoreAgents_noTracesInTheWindow_givesNoRows', () => {
    const traces = tracesOf({ run: 'run-a', lessons: 1, outcome: 'merged', ts: '2026-11-01T00:00:00.000Z' });

    expect(scoreAgents(traces, { from: '2026-12-01T00:00:00.000Z' })).toEqual([]);
    expect(scoreAgents([])).toEqual([]);
  });

  it('scoreAgents_outcomeRecordedAfterTheWindow_stillCountsTheMerge', () => {
    const traces = tracesOf({ run: 'run-a', lessons: 1, outcome: 'merged', ts: '2026-11-01T00:00:00.000Z' }).map((trace) => (trace.outcome === undefined ? trace : { ...trace, ts: '2026-12-15T00:00:00.000Z' }));

    const [score] = scoreAgents(traces, { from: '2026-11-01T00:00:00.000Z', to: '2026-11-30T00:00:00.000Z' }).filter((s) => s.agent === 'tool-design');

    expect(score?.merged).toBe(1);
  });
});

describe('renderScorecard', () => {
  it('renderScorecard_oneScore_rendersOneTableRow', () => {
    const table = renderScorecard(scoreAgents(priced(0.4, tracesOf({ run: 'run-a', lessons: 1, outcome: 'merged' }))).filter((s) => s.agent === 'tool-design'));

    expect(table.split('\n')).toEqual([expect.stringMatching(/^\| Agent \|/), expect.stringMatching(/^\|---/), '| `tool-design` | 1 | 1 | 1 | 1 | 1 of 1 | 1.0 | 0 | 0 | US$0.40 |']);
  });
});
