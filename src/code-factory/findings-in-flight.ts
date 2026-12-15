import type { PullRequestStatus } from './github-client.js';

export type SkipReason = 'in-flight' | 'rejected';

export type FindingSkip = { readonly reason: SkipReason; readonly pullRequest: string };

export type EarlierRun = {
  readonly pullRequest?: string | undefined;
  readonly workItems: readonly { readonly id: string; readonly findings: readonly { readonly id: string }[] }[];
  readonly outcomes: readonly { readonly workItem: string; readonly status: string }[];
};

// A finding committed in an open PR is in flight; in a PR closed without merging, rejected. A merged PR skips nothing: if
// adapt still reports the finding, the fix didn't work. In flight wins over rejected, since the open PR is the newer answer.
export function findingsToSkip(runs: readonly EarlierRun[], states: ReadonlyMap<string, PullRequestStatus['state']>, { includeRejected }: { readonly includeRejected: boolean }): Map<string, FindingSkip> {
  const skip = new Map<string, FindingSkip>();
  for (const run of runs) {
    if (run.pullRequest === undefined) continue;
    const state = states.get(run.pullRequest);
    const reason = state === 'open' ? 'in-flight' : state === 'closed' && !includeRejected ? 'rejected' : undefined;
    if (reason === undefined) continue;
    const committed = new Set(run.outcomes.filter((outcome) => outcome.status === 'committed').map((outcome) => outcome.workItem));
    for (const workItem of run.workItems) {
      if (!committed.has(workItem.id)) continue;
      for (const finding of workItem.findings) {
        if (skip.get(finding.id)?.reason !== 'in-flight') skip.set(finding.id, { reason, pullRequest: run.pullRequest });
      }
    }
  }
  return skip;
}
