import { z } from 'zod';
import type { Clock, SecretRules } from '../shared/index.js';
import type { GitHubClient } from './github-client.js';
import { createTracer, type Trace, type TraceSink } from './trace.js';

const id = z.string().min(1);

// The fields of a CodeFactoryRun that recording its outcome reads. The rest of a runs/<id>.json file passes through unchecked.
const OutcomesSchema = z
  .array(
    z.union([
      z.looseObject({ workItem: id, status: z.literal('committed'), commit: id }),
      z.looseObject({ workItem: id, status: z.enum(['needs-person', 'dead-lettered', 'not-attempted']) }),
    ]),
  )
  .readonly();

export const PullRequestRunSchema = z.looseObject({ id, pullRequest: id.optional(), outcomes: OutcomesSchema }).readonly();

// The fields of a runs/<id>-revision-<n>.json file that recording its run's outcome reads. Its commits are on the run's PR.
export const PullRequestRevisionSchema = z.looseObject({ run: id, outcomes: OutcomesSchema }).readonly();

export type PullRequestRun = z.infer<typeof PullRequestRunSchema>;

export type PullRequestOutcomeDeps = { readonly github: GitHubClient; readonly traces: TraceSink; readonly clock: Clock; readonly rules: SecretRules };

// A commit people commented on is `changes-requested`, the others take the PR's state. Writes nothing while the PR is open.
// Ids come from the commit, so recording a closed PR again repeats them.
export async function recordPullRequestOutcome(run: PullRequestRun, deps: PullRequestOutcomeDeps): Promise<Trace[]> {
  if (run.pullRequest === undefined) return [];
  const { state, comments } = await deps.github.getPullRequest(run.pullRequest);
  if (state === 'open') return [];

  const trace = createTracer({ run: run.id, sink: deps.traces, clock: deps.clock, rules: deps.rules });
  const written: Trace[] = [];
  for (const outcome of run.outcomes) {
    if (outcome.status !== 'committed') continue;
    const onCommit = comments.filter((comment) => comment.commitId === outcome.commit).map(({ path, body }) => ({ path, body }));
    written.push(
      await trace({
        workItem: outcome.workItem,
        agent: 'orchestrator',
        step: 'outcome',
        commit: outcome.commit,
        versions: {},
        toolCalls: [],
        outcome: { pr: onCommit.length > 0 ? 'changes-requested' : state, comments: onCommit },
      }, `outcome:${outcome.commit}`),
    );
  }
  return written;
}
