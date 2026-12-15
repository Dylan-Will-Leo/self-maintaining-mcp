import { createHash } from 'node:crypto';
import { type Lesson, renderLessonsFile, type Trace, TraceSchema } from '../src/code-factory/index.js';

export const RECURRING_COMMENT = 'Say which values each parameter takes in its description.';

export const traceId = (...parts: string[]): string => createHash('sha256').update(parts.join(':')).digest('hex').slice(0, 16);

type Review = { readonly verdict: 'approved' | 'changes-requested'; readonly comments: readonly string[] };

export type WorkItemTraces = {
  readonly run: string;
  readonly lessons: number;  // the lessons version the specialist loaded
  readonly reviews?: readonly Review[];
  readonly outcome?: 'merged' | 'closed' | 'changes-requested';
  readonly peopleSaid?: readonly string[];
  readonly commit?: string;  // the sha the outcome trace names
  readonly ts?: string;
  readonly analyser?: string;  // the analyser the work item fixed
  readonly server?: string;  // on every trace but the outcome, as runCodeFactory writes them
};

// One tool-design work item: its change step, each review, and the PR outcome once the PR closed.
export function tracesOf({ run: runId, lessons, reviews = [{ verdict: 'approved', comments: ['Looks right.'] }], outcome, peopleSaid = [], commit = traceId(runId, 'commit'), ts = '2026-11-01T00:00:00.000Z', analyser = 'tool-schema', server }: WorkItemTraces): Trace[] {
  const workItem = traceId(runId, 'work-item');
  const base = { run: runId, workItem, ts, toolCalls: [] };
  const onServer = server === undefined ? {} : { server };
  return [
    { ...base, ...onServer, id: traceId(runId, 'change'), agent: 'tool-design', step: 'change', versions: { skill: 1, lessons, analyserSkills: { [analyser]: 1 }, prompt: 2 }, diffSummary: 'src/server.ts +3 -1', result: 'passed' },
    ...reviews.map((review, i) => ({ ...base, ...onServer, id: traceId(runId, 'review', String(i)), agent: 'reviewer', step: 'review', versions: { skill: 1, lessons: 1, prompt: 2 }, result: review.verdict, comments: review.comments })),
    ...(outcome === undefined
      ? []
      : [{ ...base, id: traceId(runId, 'outcome'), agent: 'orchestrator', step: 'outcome', commit, versions: {}, toolCalls: [], outcome: { pr: outcome, comments: peopleSaid.map((body) => ({ path: 'src/server.ts', body })) } }]),
  ].map((trace) => TraceSchema.parse(trace));
}

export const lessonsFile = (version: number, lessons: readonly Lesson[]) =>
  renderLessonsFile({ name: 'tool-design lessons', version, description: 'Fixture lessons for tool-design.', lessons: [...lessons] });

// Three work items at lessons version 2, each asked the same change once.
export const recurringComment = ['run-a', 'run-b', 'run-c'].flatMap((runId) =>
  tracesOf({ run: runId, lessons: 2, reviews: [{ verdict: 'changes-requested', comments: [RECURRING_COMMENT] }, { verdict: 'approved', comments: ['Fixed.'] }], outcome: 'merged' }),
);

export const recurringReviewIds = ['run-a', 'run-b', 'run-c'].map((runId) => traceId(runId, 'review', '0'));

// tool-design's tool-schema analyser skill, which fixtures/llm/learner-promote rewrites.
export const TOOL_SCHEMA_SKILL = [
  '---',
  'name: tool-schema',
  'version: 1',
  'description: How to fix tool-schema findings.',
  '---',
  '',
  '# tool-schema',
  '',
  '## Describing a parameter',
  '',
  '- Say what the value is and its format.',
  '',
  '## Typing a parameter',
  '',
  '- Type the parameter by what the handler accepts.',
  '',
].join('\n');
