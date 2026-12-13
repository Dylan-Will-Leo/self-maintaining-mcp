import type { CodeFactoryRun, Trace, WorkItem, WorkItemOutcome } from '../../code-factory/index.js';

// Where a step stands. A step is `running` from the trace before it until its own trace arrives.
export type Mark = 'passed' | 'failed' | 'needs-person' | 'running';

export type Steps = {
  readonly tester?: Mark;  // the tester writing the test
  readonly specialist?: Mark;  // the latest change
  readonly checks?: Mark;  // the tester's verify step: tests, lint, typecheck and the rerun
  readonly review: readonly Mark[];  // one per review round
};

export type WorkItemStatus = 'waiting' | 'running' | 'committed' | 'needs-person' | 'failed' | 'not-attempted';

export type WorkItemProgress = {
  readonly id: string;
  readonly target: string;
  readonly specialist: string;
  readonly steps: Steps;
  readonly status: WorkItemStatus;
  readonly commit?: string;
  readonly reason?: string;  // why it was left for a person or failed, from the run's outcome
};

export type FactoryEnd = { readonly costUsd: number; readonly elapsedMs: number; readonly branch: string; readonly pullRequest?: string };

export type FactoryProgress = {
  readonly server: string;
  readonly dryRun: boolean;
  readonly workItems: readonly WorkItemProgress[];
  readonly end?: FactoryEnd;  // set once the run returns
};

export type FactoryStart = { readonly server: string; readonly workItems: readonly WorkItem[]; readonly dryRun: boolean };

const NO_STEPS: Steps = { review: [] };

const waiting = (workItem: WorkItem): WorkItemProgress => ({ id: workItem.id, target: workItem.target.name, specialist: workItem.specialist, steps: NO_STEPS, status: 'waiting' });

export const startFactoryProgress = ({ server, workItems, dryRun }: FactoryStart): FactoryProgress => ({ server, dryRun, workItems: workItems.map(waiting) });

const markOf = (result: Trace['result']): Mark => {
  if (result === 'passed' || result === 'approved') return 'passed';
  if (result === 'needs-person') return 'needs-person';
  return 'failed';
};

const replaceLastRunning = (review: readonly Mark[], mark: Mark): readonly Mark[] => (review.at(-1) === 'running' ? [...review.slice(0, -1), mark] : [...review, mark]);

// The step a trace finishes, and the step it starts when it passed.
function stepsAfter(steps: Steps, trace: Trace, mark: Mark): Steps {
  const next = mark === 'passed';
  switch (trace.step) {
    case 'write':
      return { ...steps, tester: mark, ...(next ? { specialist: 'running' } : {}) };
    case 'change':
      return { ...steps, specialist: mark, ...(next ? { checks: 'running' } : {}) };
    case 'verify':
      return { ...steps, checks: mark, ...(next ? { review: [...steps.review, 'running'] } : {}) };
    case 'review':
      return { ...steps, review: replaceLastRunning(steps.review, trace.result === 'changes-requested' ? 'failed' : mark), ...(trace.result === 'changes-requested' ? { specialist: 'running' } : {}) };
    default:
      return steps;
  }
}

function statusAfter(item: WorkItemProgress, trace: Trace, mark: Mark): Pick<WorkItemProgress, 'status' | 'commit'> {
  if (trace.step === 'commit' && mark === 'passed') return { status: 'committed', ...(trace.commit === undefined ? {} : { commit: trace.commit }) };
  if (mark === 'needs-person') return { status: 'needs-person' };
  if (mark === 'failed' && trace.result !== 'changes-requested') return { status: 'failed' };
  return { status: 'running', ...(item.commit === undefined ? {} : { commit: item.commit }) };
}

const isDone = (item: WorkItemProgress): boolean => item.status !== 'waiting' && item.status !== 'running';

// A work item shown running before any of its traces arrived goes back to waiting when another one's trace arrives.
const unstarted = (item: WorkItemProgress): boolean => item.status === 'running' && item.steps.tester === 'running';

const run = (item: WorkItemProgress): WorkItemProgress => ({ ...item, status: 'running', steps: { tester: 'running', review: [] } });

// The code factory works through one work item at a time: once none is running, the next waiting one starts.
function startNext(items: readonly WorkItemProgress[]): readonly WorkItemProgress[] {
  if (items.some((item) => item.status === 'running')) return items;
  const next = items.findIndex((item) => item.status === 'waiting');
  return next === -1 ? items : items.map((item, i) => (i === next ? run(item) : item));
}

// A follow-up handed off during the run: the intake didn't list it, so its target is unknown until the run ends.
const followUp = (trace: Trace & { readonly workItem: string }): WorkItemProgress => ({ id: trace.workItem, target: trace.workItem.slice(0, 8), specialist: trace.agent, steps: NO_STEPS, status: 'waiting' });

function applyToWorkItem(items: readonly WorkItemProgress[], trace: Trace & { readonly workItem: string }): readonly WorkItemProgress[] {
  const known = items.some((item) => item.id === trace.workItem) ? items : [...items, followUp(trace)];
  return known.map((item) => {
    if (item.id !== trace.workItem) return unstarted(item) ? { ...item, status: 'waiting', steps: NO_STEPS } : item;
    const mark = markOf(trace.result);
    const specialist = trace.step === 'change' ? trace.agent : item.specialist;
    return { ...item, specialist, steps: stepsAfter(item.steps, trace, mark), ...statusAfter(item, trace, mark) };
  });
}

/** The progress after one more trace. Outcome traces change nothing. */
export function applyTrace(progress: FactoryProgress, trace: Trace): FactoryProgress {
  if (trace.result === undefined || progress.end !== undefined) return progress;
  const items = trace.workItem === undefined ? progress.workItems : applyToWorkItem(progress.workItems, { ...trace, workItem: trace.workItem });
  return { ...progress, workItems: startNext(items) };
}

const finishedSteps = (steps: Steps): Steps => ({
  ...(steps.tester === undefined || steps.tester === 'running' ? {} : { tester: steps.tester }),
  ...(steps.specialist === undefined || steps.specialist === 'running' ? {} : { specialist: steps.specialist }),
  ...(steps.checks === undefined || steps.checks === 'running' ? {} : { checks: steps.checks }),
  review: steps.review.filter((mark) => mark !== 'running'),
});

function withOutcome(item: WorkItemProgress, outcome: WorkItemOutcome | undefined): WorkItemProgress {
  const steps = finishedSteps(item.steps);
  const identity = { id: item.id, target: item.target, specialist: item.specialist };
  switch (outcome?.status) {
    case 'committed':
      return { ...identity, steps, status: 'committed', commit: outcome.commit };
    case 'needs-person':
      return { ...identity, steps, status: 'needs-person', reason: outcome.reason };
    case 'dead-lettered':
      return { ...identity, steps, status: 'failed', reason: `${outcome.agent} failed at ${outcome.step}: ${outcome.reason}` };
    case 'not-attempted':
      return { ...identity, steps, status: 'not-attempted', reason: outcome.reason };
    default:
      return { ...identity, steps, status: isDone(item) ? item.status : 'not-attempted' };
  }
}

/** The progress once the run returns: its outcomes, follow-ups and totals replace what the traces showed. */
export function finishFactoryProgress(progress: FactoryProgress, result: CodeFactoryRun, elapsedMs: number): FactoryProgress {
  const workItems = result.workItems.map((workItem) => {
    const item = progress.workItems.find((candidate) => candidate.id === workItem.id) ?? waiting(workItem);
    const known = { ...item, target: workItem.target.name, specialist: workItem.specialist };
    return withOutcome(known, result.outcomes.find((outcome) => outcome.workItem === workItem.id));
  });
  const end = { costUsd: result.cost.totalUsd, elapsedMs, branch: result.branch, ...(result.pullRequest === undefined ? {} : { pullRequest: result.pullRequest }) };
  return { ...progress, workItems, end };
}
