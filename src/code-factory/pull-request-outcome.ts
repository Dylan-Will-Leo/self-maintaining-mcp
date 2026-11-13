import type { Clock, SecretRules } from '../shared/index.js';
import type { GitHubClient } from './github-client.js';
import type { CodeFactoryRun } from './run-code-factory.js';
import { createTracer, type Trace, type TraceSink } from './trace.js';

export type PullRequestOutcomeDeps = { readonly github: GitHubClient; readonly traces: TraceSink; readonly clock: Clock; readonly rules: SecretRules };

// A commit people commented on is `changes-requested`, the others take the PR's state. Writes nothing while the PR is open.
// Ids come from the commit, so recording a closed PR again repeats them.
export async function recordPullRequestOutcome(run: CodeFactoryRun, deps: PullRequestOutcomeDeps): Promise<Trace[]> {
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
