import { createHash } from 'node:crypto';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { type BaseCheckpointSaver, MemorySaver } from '@langchain/langgraph';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { type AdaptReport, AdaptReportSchema, type ReportDeadLetter } from '../mcp/index.js';
import { canonicalJson, type Clock, createDeadLetter, type DeadLetterSink, errorReason, type Finding, type ModelPrice } from '../shared/index.js';
import { createRunBudget, DEFAULT_RUN_BUDGET, type RunBudget } from './budget.js';
import type { GitClient, Run } from './git-client.js';
import type { GitHubClient } from './github-client.js';
import { buildWorkItems, InvalidReport, type WorkItem } from './intake.js';
import type { MemoryAgent, MemoryStore } from './memory-store.js';
import { renderPullRequest } from './render-pull-request.js';
import { readToolSnapshot, writeToolSnapshot } from './repo-config.js';
import type { AdaptRerunDeps, RerunResult, ToolLister } from './rerun.js';
import { createWorkspaceTools } from './tools.js';
import type { AgentName } from './routing.js';
import { createTracer, summarizeDiff, type Tracer, type TraceSink } from './trace.js';
import { type CheckResult, type Handoff, runWorkItem, type WorkItemDeps, type WorkItemRequest } from './work-item-graph.js';
import { openWorkspace, runBranch } from './workspace.js';

export type WorkItemOutcome =
  | {
      readonly workItem: string;
      readonly status: 'committed';
      readonly commit: string;
      readonly reviewRounds: number;
      readonly checks: readonly CheckResult[];
      readonly rerun: RerunResult;
      readonly comments: readonly string[];  // the reviewer's
      readonly handoffs: readonly Handoff[];  // queued as follow-ups. Always empty on a follow-up, whose handoffs are ignored
    }
  | { readonly workItem: string; readonly status: 'needs-person'; readonly reason: string }
  | { readonly workItem: string; readonly status: 'dead-lettered'; readonly agent: AgentName; readonly step: string; readonly deadLetter: string; readonly reason: string }
  | { readonly workItem: string; readonly status: 'not-attempted'; readonly reason: string };  // the run budget was spent

export type CodeFactoryRun = {
  readonly id: string;
  readonly server: string;
  readonly branch: string;
  readonly workItems: readonly WorkItem[];  // follow-ups after the intake's
  readonly outcomes: readonly WorkItemOutcome[];
  readonly needsPerson: readonly Finding[];
  readonly deadLetters: readonly ReportDeadLetter[];  // the reports' own
  readonly pullRequest?: string;
};

export type RunCodeFactoryInput = { readonly reports: readonly unknown[]; readonly repo: string; readonly githubRepo: string };

export type RunCodeFactoryDeps = {
  readonly models: Readonly<Record<MemoryAgent, BaseChatModel>>;
  readonly prices: Readonly<Record<MemoryAgent, ModelPrice>>;  // each agent's model price, from modelPrice(config, role)
  readonly budget?: Partial<RunBudget>;  // DEFAULT_RUN_BUDGET for anything left out
  readonly run: Run;
  readonly git: GitClient;
  readonly github: GitHubClient;
  readonly memory: MemoryStore;
  readonly tools: ToolLister;
  readonly adapt: AdaptRerunDeps;
  readonly clock: Clock;
  readonly deadLetters: DeadLetterSink;
  readonly traces: TraceSink;
  readonly checkpointer?: BaseCheckpointSaver;
};

export async function runCodeFactory({ reports, repo, githubRepo }: RunCodeFactoryInput, deps: RunCodeFactoryDeps): Promise<CodeFactoryRun> {
  const intake = buildWorkItems(reports);
  const { server, window } = firstReport(reports);
  const startedAt = deps.clock();
  const id = hash(`${server}:${startedAt.toISOString()}`);
  const trace = createTracer({ run: id, sink: deps.traces, clock: deps.clock, rules: deps.adapt.settings.analysers['secret-exposure'] });
  const orchestrator = { agent: 'orchestrator', versions: {}, toolCalls: [] } as const;
  await trace({ ...orchestrator, step: 'intake', result: 'passed' });
  const run = {
    id,
    server,
    branch: runBranch(server, startedAt),
    workItems: intake.workItems,
    outcomes: [],
    needsPerson: intake.needsPerson,
    deadLetters: intake.deadLetters,
  };
  if (intake.workItems.length === 0) return run;

  const { worktree, branch, base } = await openWorkspace({ repo, server }, deps);
  const budget = { ...DEFAULT_RUN_BUDGET, ...deps.budget };
  const spend = createRunBudget(budget, deps.prices);
  const workItems = [...intake.workItems];
  const outcomes: WorkItemOutcome[] = [];
  try {
    const workItemDeps = {
      models: deps.models,
      memory: deps.memory,
      git: deps.git,
      workspace: await createWorkspaceTools(worktree, deps.run),
      rerun: { tools: deps.tools, adapt: deps.adapt, window, clock: deps.clock },
      checkpointer: deps.checkpointer ?? new MemorySaver(),
      budget: spend,
      maxReviewRounds: budget.maxReviewRounds,
      trace,
    };
    const queue = [...intake.workItems];
    for (let workItem = queue.shift(); workItem !== undefined; workItem = queue.shift()) {
      const stop = spend.startWorkItem();
      if (stop !== undefined) {
        outcomes.push({ workItem: workItem.id, status: 'not-attempted', reason: stop });
        continue;
      }
      const outcome = await runOne({ run: id, server, worktree, workItem }, workItemDeps, { ...deps, trace });
      outcomes.push(outcome);
      // A follow-up runs next, so it starts from the commit that handed off.
      if (outcome.status === 'committed') {
        const followUps = outcome.handoffs.map((handoff) => followUp(workItem, handoff));
        queue.unshift(...followUps);
        workItems.push(...followUps);
      }
    }
    if (hasCommit(outcomes)) await deps.git.push(worktree, branch);
  } finally {
    await deps.git.removeWorktree(repo, worktree);
    // A branch with commits is kept even when pushing fails, so no work is lost. The next run takes a new branch name.
    if (!hasCommit(outcomes)) await deps.git.deleteBranch(repo, branch);
  }

  const finished = { ...run, branch, workItems, outcomes };
  if (!hasCommit(outcomes)) return finished;
  const committed = outcomes.filter((outcome) => outcome.status === 'committed').length;
  let pullRequest: string;
  try {
    pullRequest = await deps.github.openPullRequest({
      repo: githubRepo,
      base,
      branch,
      title: `code-factory: ${committed} ${committed === 1 ? 'fix' : 'fixes'} for ${server}`,
      body: renderPullRequest(finished),
    });
  } catch (error) {
    await trace({ ...orchestrator, step: 'pull-request', result: 'failed' });
    throw error;
  }
  await trace({ ...orchestrator, step: 'pull-request', result: 'passed' });
  return { ...finished, pullRequest };
}

// Commits a work item that passed, or resets the worktree and dead-letters it or leaves it for a person. Nothing a work
// item does fails the run, and a reset work item leaves nothing behind for the next one.
async function runOne(request: WorkItemRequest, workItemDeps: WorkItemDeps, deps: RunCodeFactoryDeps & { readonly trace: Tracer }): Promise<WorkItemOutcome> {
  const { worktree, workItem } = request;
  const deadLettered = async ({ agent, step, reason }: { agent: AgentName; step: string; reason: string }): Promise<WorkItemOutcome> => {
    await deps.git.reset(worktree);
    const deadLetter = createDeadLetter({ method: 'work-item', server: request.server, generatedAt: deps.clock().toISOString(), reason, agent, step, workItem: workItem.id }, deps.adapt.settings);
    await deps.deadLetters.write(deadLetter);
    return { workItem: workItem.id, status: 'dead-lettered', agent, step, deadLetter: deadLetter.id, reason: deadLetter.reason };
  };
  const orchestrator = (step: string, error: unknown) => deadLettered({ agent: 'orchestrator', step, reason: errorReason(error) });

  let toolsBefore: readonly Tool[];
  try {
    toolsBefore = await deps.tools.listTools(worktree);
  } catch (error) {
    return orchestrator('list-tools', error);
  }
  const result = await runWorkItem(request, workItemDeps);
  if (result.status === 'failed') return deadLettered(result.failure);
  if (result.status === 'needs-person') {
    await deps.git.reset(worktree);
    return { workItem: workItem.id, status: 'needs-person', reason: result.reason };
  }
  const commitTrace = { workItem: workItem.id, agent: 'orchestrator', step: 'commit', versions: {}, toolCalls: [] } as const;
  let committed: { diffSummary: string; commit: string };
  try {
    await updateToolSnapshot(worktree, toolsBefore, deps);
    const diffSummary = summarizeDiff(await deps.git.diff(worktree));
    committed = { diffSummary, commit: await deps.git.commit(worktree, commitMessage(workItem)) };
  } catch (error) {
    await deps.trace({ ...commitTrace, result: 'failed' });
    return orchestrator('commit', error);
  }
  await deps.trace({ ...commitTrace, ...committed, result: 'passed' });
  const { checks, rerun, comments, reviewRounds } = result;
  const handoffs = workItem.handoff === undefined ? result.handoffs : [];
  return { workItem: workItem.id, status: 'committed', commit: committed.commit, reviewRounds, checks, rerun, comments, handoffs };
}

// A follow-up has no findings of its own: its handoff says what to do. It takes the urgency of the work item that handed off.
const followUp = (from: WorkItem, { specialist, target, reason }: Handoff): WorkItem => ({
  id: hash(`${from.id}:${specialist}:${target.kind}:${target.name}:${reason}`),
  specialist,
  target,
  findings: [],
  urgency: from.urgency,
  handoff: { from: from.id, reason },
});

const hasCommit = (outcomes: readonly WorkItemOutcome[]): boolean => outcomes.some((outcome) => outcome.status === 'committed');

// buildWorkItems has validated every report, so this parse only reads their headers.
function firstReport(reports: readonly unknown[]): AdaptReport {
  const [first, ...rest] = reports.map((report) => AdaptReportSchema.parse(report));
  if (first === undefined) throw new InvalidReport('reports', 'at least one report is needed');
  const servers = new Set([first, ...rest].map((report) => report.server));
  if (servers.size > 1) throw new InvalidReport('reports', `the reports are for more than one server: ${[...servers].join(', ')}`);
  return first;
}

// Merging the PR approves the new tools, so rug-pull doesn't flag our own change next run.
async function updateToolSnapshot(worktree: string, toolsBefore: readonly Tool[], deps: Pick<RunCodeFactoryDeps, 'tools' | 'clock'>): Promise<void> {
  if ((await readToolSnapshot(worktree)) === undefined) return;
  const tools = await deps.tools.listTools(worktree);
  if (canonicalJson(tools) === canonicalJson(toolsBefore)) return;
  await writeToolSnapshot(worktree, { approvedAt: deps.clock().toISOString(), tools });
}

const commitMessage = (workItem: WorkItem): string => {
  const { handoff, target, specialist, findings } = workItem;
  if (handoff !== undefined) return `fix(${target.name}): follow-up to ${handoff.from}\n\nHandoff: ${handoff.reason}\nSpecialist: ${specialist}\n`;
  const analysers = [...new Set(findings.map((f) => f.analyser))].join(', ');
  return `fix(${target.name}): ${analysers}\n\nFindings: ${findings.map((f) => f.id).join(', ')}\nSpecialist: ${specialist}\n`;
};

const hash = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);
