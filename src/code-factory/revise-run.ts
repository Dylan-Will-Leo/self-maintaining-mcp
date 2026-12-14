import { createHash } from 'node:crypto';
import { MemorySaver } from '@langchain/langgraph';
import { redactSecrets } from '../shared/index.js';
import { type CodeFactoryCost, createRunBudget, DEFAULT_RUN_BUDGET } from './budget.js';
import type { ThreadedReviewComment } from './github-client.js';
import { InvalidReport, type WorkItem } from './intake.js';
import { type CodeFactoryRun, runOne, type RunCodeFactoryDeps, type WorkItemOutcome } from './run-code-factory.js';
import { createWorkspaceTools } from './tools.js';
import { createTracer } from './trace.js';
import { openRunWorkspace } from './workspace.js';

export type RevisionOutcome = WorkItemOutcome & { readonly comment: number };

export type RevisionReply = { readonly comment: number; readonly kind: 'committed' | 'for-a-person' | 'dead-lettered'; readonly body: string };

export type Revision = {
  readonly run: string;
  readonly outcomes: readonly RevisionOutcome[];
  readonly replies: readonly RevisionReply[];
  readonly skipped: readonly { readonly comment: number; readonly reason: 'answered' | 'not-a-maintainer' }[];
  readonly cost: CodeFactoryCost;
};

// The run fields a revision reads. A run file parsed with CodeFactoryRunSchema has them all.
export type RevisedRun = Pick<CodeFactoryRun, 'id' | 'server' | 'branch' | 'workItems' | 'outcomes'> & {
  readonly pullRequest?: string | undefined;
  readonly window?: CodeFactoryRun['window'] | undefined;
};

export type ReviseRunInput = { readonly run: RevisedRun; readonly repo: string };

// Anyone can comment on a public repo, and a comment is text a specialist acts on, so only people who can merge count.
const MAINTAINERS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

/** The hidden line in each code factory reply that marks its comment answered. */
export const replyMarker = (comment: number): string => `<!-- code-factory:reply:${comment} -->`;

// Each unanswered change request by a maintainer becomes one revision of the work item whose commit changed the commented
// file: tester, specialist, tester and reviewer, as in a run, on the run's branch. Commits are pushed before any reply
// names them. A reply never quotes the comment back, and no thread is resolved: the person who opened it does that.
export async function reviseRun({ run, repo }: ReviseRunInput, deps: RunCodeFactoryDeps): Promise<Revision> {
  const { pullRequest } = run;
  if (pullRequest === undefined) throw new InvalidReport(`run ${run.id}`, 'it opened no pull request, so there is nothing to revise');
  const { state } = await deps.github.getPullRequest(pullRequest);
  if (state !== 'open') throw new InvalidReport(`run ${run.id}`, `its pull request ${pullRequest} is ${state}, not open`);

  const comments = await deps.github.listReviewComments(pullRequest);
  const answered = new Set(comments.flatMap((c) => (c.inReplyTo !== undefined && c.body.includes(replyMarker(c.inReplyTo)) ? [c.inReplyTo] : [])));
  const skipped: Revision['skipped'][number][] = [];
  const toAnswer: ThreadedReviewComment[] = [];
  for (const comment of comments) {
    if (comment.inReplyTo !== undefined) continue;
    if (answered.has(comment.id)) skipped.push({ comment: comment.id, reason: 'answered' });
    else if (!MAINTAINERS.has(comment.authorAssociation)) skipped.push({ comment: comment.id, reason: 'not-a-maintainer' });
    else toAnswer.push(comment);
  }
  const budget = { ...DEFAULT_RUN_BUDGET, ...deps.budget };
  const spend = createRunBudget(budget, deps.prices);
  if (toAnswer.length === 0) return { run: run.id, outcomes: [], replies: [], skipped, cost: spend.summary() };

  const routes = await routeByPath(run, repo, deps);
  const rules = deps.adapt.settings.analysers['secret-exposure'];
  const worktree = await openRunWorkspace({ repo, branch: run.branch }, deps);
  const outcomes: RevisionOutcome[] = [];
  const pending: { readonly comment: number; readonly kind: RevisionReply['kind']; readonly text: string }[] = [];
  try {
    const workspace = await createWorkspaceTools(worktree, deps.run);
    for (const comment of toAnswer) {
      const original = routes.get(comment.path);
      if (original === undefined) {
        pending.push({ comment: comment.id, kind: 'for-a-person', text: `No commit in this pull request changed \`${comment.path}\`, so this is left for a person.` });
        continue;
      }
      const stop = spend.startWorkItem();
      if (stop !== undefined) {
        // No reply, so the next revise picks the comment up again.
        outcomes.push({ workItem: original.id, status: 'not-attempted', reason: stop, comment: comment.id });
        continue;
      }
      const workItem: WorkItem = { ...original, id: hash(`${original.id}:revision:${comment.id}`) };
      const trace = createTracer({ run: run.id, server: run.server, revisionOf: comment.id, sink: deps.traces, clock: deps.clock, rules });
      const request = { run: run.id, server: run.server, worktree, workItem, reviewComment: { id: comment.id, path: comment.path, body: comment.body } };
      const workItemDeps = {
        models: deps.models,
        memory: deps.memory,
        git: deps.git,
        workspace,
        rerun: { server: run.server, tools: deps.tools, adapt: deps.adapt, clock: deps.clock, ...(run.window === undefined ? {} : { window: run.window }), ...(deps.api === undefined ? {} : { api: deps.api }) },
        checkpointer: deps.checkpointer ?? new MemorySaver(),
        budget: spend,
        maxReviewRounds: budget.maxReviewRounds,
        trace,
      };
      const { outcome } = await runOne(request, workItemDeps, { ...deps, trace });
      outcomes.push({ ...outcome, comment: comment.id });
      pending.push(replyFor(comment.id, outcome));
    }
    if (outcomes.some((outcome) => outcome.status === 'committed')) await deps.git.push(worktree, run.branch);
  } finally {
    await deps.git.removeWorktree(repo, worktree);
  }

  const replies: RevisionReply[] = [];
  for (const { comment, kind, text } of pending) {
    const body = `${redactSecrets(text, rules)}\n\n${replyMarker(comment)}`;
    await deps.github.replyToReviewComment(pullRequest, comment, body);
    replies.push({ comment, kind, body });
  }
  return { run: run.id, outcomes, replies, skipped, cost: spend.summary() };
}

// Each file to the work item whose commit last changed it. A commit the checkout lacks changes nothing it can see.
async function routeByPath(run: RevisedRun, repo: string, deps: Pick<RunCodeFactoryDeps, 'git'>): Promise<Map<string, WorkItem>> {
  const workItems = new Map(run.workItems.map((workItem) => [workItem.id, workItem]));
  const routes = new Map<string, WorkItem>();
  for (const outcome of run.outcomes) {
    const workItem = workItems.get(outcome.workItem);
    if (outcome.status !== 'committed' || workItem === undefined) continue;
    const shown = await deps.git.show(repo, outcome.commit);
    for (const path of changedPaths(shown?.diff ?? '')) routes.set(path, workItem);
  }
  return routes;
}

const changedPaths = (diff: string): string[] => [...diff.matchAll(/^diff --git a\/.+ b\/(.+)$/gm)].flatMap((match) => (match[1] === undefined ? [] : [match[1]]));

function replyFor(comment: number, outcome: WorkItemOutcome): { readonly comment: number; readonly kind: RevisionReply['kind']; readonly text: string } {
  switch (outcome.status) {
    case 'committed':
      return { comment, kind: 'committed', text: `Done in ${outcome.commit.slice(0, 7)}. ${outcome.comments.join(' ')}`.trim() };
    case 'needs-person':
      return { comment, kind: 'for-a-person', text: `Left for a person: ${outcome.reason}` };
    case 'dead-lettered':
      return { comment, kind: 'dead-lettered', text: `The code factory couldn't make this change: ${outcome.reason} (dead letter \`${outcome.deadLetter}\`).` };
    case 'not-attempted':
      throw new Error('a work item that was not attempted gets no reply');
    default: {
      const unknown: never = outcome;
      throw new Error(`unknown outcome ${JSON.stringify(unknown)}`);
    }
  }
}

const hash = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);
