import { createHash } from 'node:crypto';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { type BaseCheckpointSaver, MemorySaver } from '@langchain/langgraph';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import type { SpecReport } from '../api/index.js';
import type { AdaptReport } from '../mcp/index.js';
import { canonicalJson, type Clock, createDeadLetter, type DeadLetterSink, errorReason, type Finding, type ModelPrice } from '../shared/index.js';
import { type CodeFactoryCost, createRunBudget, DEFAULT_RUN_BUDGET, type RunBudget } from './budget.js';
import type { GitClient, Run } from './git-client.js';
import type { GitHubClient } from './github-client.js';
import type { FindingSkip } from './findings-in-flight.js';
import { buildWorkItems, InvalidReport, isSpecReport, parseReport, type ReportDeadLetter, type SkippedFinding, type WorkItem } from './intake.js';
import type { MemoryAgent, MemoryStore } from './memory-store.js';
import { renderPullRequest } from './render-pull-request.js';
import { readApiSnapshot, readToolSnapshot, writeApiSnapshot, writeToolSnapshot } from './repo-config.js';
import type { AdaptRerunDeps, ApiRerunDeps, RerunResult, ToolLister } from './rerun.js';
import { createWorkspaceTools } from './tools.js';
import type { AgentName } from './routing.js';
import { createTracer, summarizeDiff, type Tracer, type TraceSink } from './trace.js';
import { type CheckResult, type Handoff, runWorkItem, type WorkItemDeps, type WorkItemRequest, workItemSummary } from './work-item-graph.js';
import type { WorkHistory } from './work-history.js';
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

export type ApiSnapshotMove = {
  readonly from: string;  // the spec report's versions
  readonly to: string;
  readonly moved: boolean;
  readonly open: readonly string[];  // ids of spec findings neither committed nor left for a person
  readonly commit?: string;  // none when the snapshot already held the new spec
};

export type CodeFactoryRun = {
  readonly id: string;
  readonly server: string;
  readonly branch: string;
  readonly workItems: readonly WorkItem[];  // follow-ups after the intake's
  readonly outcomes: readonly WorkItemOutcome[];
  readonly needsPerson: readonly Finding[];
  readonly skipped: readonly SkippedFinding[];
  readonly deadLetters: readonly ReportDeadLetter[];  // the reports' own
  readonly window?: AdaptReport['window'];  // the adapt report's, which a revision's rerun needs. None with only spec reports
  readonly apiSnapshot?: ApiSnapshotMove;  // only in a run with a spec report
  readonly cost: CodeFactoryCost;
  readonly pullRequest?: string;
};

// skip: findings already in an open PR, or in one a person closed, by finding id. See findingsToSkip.
export type RunCodeFactoryInput = { readonly reports: readonly unknown[]; readonly repo: string; readonly githubRepo: string; readonly skip?: ReadonlyMap<string, FindingSkip> };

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
  readonly api?: ApiRerunDeps;  // needed when a report is a spec report
  readonly clock: Clock;
  readonly deadLetters: DeadLetterSink;
  readonly traces: TraceSink;
  readonly checkpointer?: BaseCheckpointSaver;
  readonly history?: WorkHistory;  // past work items: each finished one is recorded, and specialists see the most similar
};

export async function runCodeFactory({ reports, repo, githubRepo, skip }: RunCodeFactoryInput, deps: RunCodeFactoryDeps): Promise<CodeFactoryRun> {
  const intake = buildWorkItems(reports, skip === undefined ? {} : { skip });
  const { server, window, specReport } = reportHeaders(reports);
  if (specReport !== undefined && deps.api === undefined) throw new InvalidReport('reports', 'a spec report needs the new API spec: pass deps.api');
  const startedAt = deps.clock();
  const id = hash(`${server}:${startedAt.toISOString()}`);
  const trace = createTracer({ run: id, server, sink: deps.traces, clock: deps.clock, rules: deps.adapt.settings.analysers['secret-exposure'] });
  const orchestrator = { agent: 'orchestrator', versions: {}, toolCalls: [] } as const;
  await trace({ ...orchestrator, step: 'intake', result: 'passed' });
  const budget = { ...DEFAULT_RUN_BUDGET, ...deps.budget };
  const spend = createRunBudget(budget, deps.prices);
  const run = {
    id,
    server,
    branch: runBranch(server, startedAt),
    workItems: intake.workItems,
    outcomes: [],
    needsPerson: intake.needsPerson,
    skipped: intake.skipped,
    deadLetters: intake.deadLetters,
    ...(window === undefined ? {} : { window }),
  };
  if (intake.workItems.length === 0) return { ...run, cost: spend.summary() };

  const { worktree, branch, base } = await openWorkspace({ repo, branch: run.branch }, deps);
  const workItems = [...intake.workItems];
  const outcomes: WorkItemOutcome[] = [];
  let apiSnapshot: ApiSnapshotMove | undefined;
  try {
    const workItemDeps = {
      models: deps.models,
      memory: deps.memory,
      git: deps.git,
      workspace: await createWorkspaceTools(worktree, deps.run),
      rerun: { server, tools: deps.tools, adapt: deps.adapt, clock: deps.clock, ...(window === undefined ? {} : { window }), ...(deps.api === undefined ? {} : { api: deps.api }) },
      checkpointer: deps.checkpointer ?? new MemorySaver(),
      budget: spend,
      maxReviewRounds: budget.maxReviewRounds,
      trace,
      ...(deps.history === undefined ? {} : { history: deps.history }),
    };
    const queue = [...intake.workItems];
    for (let workItem = queue.shift(); workItem !== undefined; workItem = queue.shift()) {
      const stop = spend.startWorkItem();
      if (stop !== undefined) {
        outcomes.push({ workItem: workItem.id, status: 'not-attempted', reason: stop });
        continue;
      }
      const { outcome, diffSummary } = await runOne({ run: id, server, worktree, workItem }, workItemDeps, { ...deps, trace });
      outcomes.push(outcome);
      if (deps.history !== undefined) await remember(deps.history, { run: id, workItem, outcome, diffSummary }, trace);
      // A follow-up runs next, so it starts from the commit that handed off.
      if (outcome.status === 'committed') {
        const followUps = outcome.handoffs.map((handoff) => followUp(workItem, handoff));
        queue.unshift(...followUps);
        workItems.push(...followUps);
      }
    }
    if (specReport !== undefined && deps.api !== undefined) {
      apiSnapshot = await moveApiSnapshot({ worktree, specReport, spec: deps.api.spec, workItems, outcomes, needsPerson: intake.needsPerson }, { ...deps, trace });
    }
    if (hasCommit(outcomes, apiSnapshot)) await deps.git.push(worktree, branch);
  } finally {
    await deps.git.removeWorktree(repo, worktree);
    // A branch with commits is kept even when pushing fails, so no work is lost. The next run takes a new branch name.
    if (!hasCommit(outcomes, apiSnapshot)) await deps.git.deleteBranch(repo, branch);
  }

  const finished = { ...run, branch, workItems, outcomes, ...(apiSnapshot === undefined ? {} : { apiSnapshot }), cost: spend.summary() };
  if (!hasCommit(outcomes, apiSnapshot)) return finished;
  const committed = outcomes.filter((outcome) => outcome.status === 'committed').length;
  let pullRequest: string;
  try {
    pullRequest = await deps.github.openPullRequest({
      repo: githubRepo,
      base,
      branch,
      title: `code-factory: ${committed} ${committed === 1 ? 'fix' : 'fixes'} for ${server}`,
      body: renderPullRequest(finished, budget),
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
export type Finished = { readonly outcome: WorkItemOutcome; readonly diffSummary?: string };

export async function runOne(request: WorkItemRequest, workItemDeps: WorkItemDeps, deps: RunCodeFactoryDeps & { readonly trace: Tracer }): Promise<Finished> {
  const { worktree, workItem } = request;
  const deadLettered = async ({ agent, step, reason }: { agent: AgentName; step: string; reason: string }): Promise<Finished> => {
    await deps.git.reset(worktree);
    const deadLetter = createDeadLetter({ method: 'work-item', server: request.server, generatedAt: deps.clock().toISOString(), reason, agent, step, workItem: workItem.id }, deps.adapt.settings);
    await deps.deadLetters.write(deadLetter);
    return { outcome: { workItem: workItem.id, status: 'dead-lettered', agent, step, deadLetter: deadLetter.id, reason: deadLetter.reason } };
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
    return { outcome: { workItem: workItem.id, status: 'needs-person', reason: result.reason } };
  }
  const commitTrace = { workItem: workItem.id, agent: 'orchestrator', step: 'commit', versions: {}, toolCalls: [] } as const;
  let committed: { diffSummary: string; commit: string };
  try {
    await updateToolSnapshot(worktree, toolsBefore, deps);
    const diffSummary = summarizeDiff(await deps.git.diff(worktree));
    committed = { diffSummary, commit: await deps.git.commit(worktree, commitMessage(workItem, request.reviewComment)) };
  } catch (error) {
    await deps.trace({ ...commitTrace, result: 'failed' });
    return orchestrator('commit', error);
  }
  await deps.trace({ ...commitTrace, ...committed, result: 'passed' });
  const { checks, rerun, comments, reviewRounds } = result;
  const handoffs = workItem.handoff === undefined ? result.handoffs : [];
  return { outcome: { workItem: workItem.id, status: 'committed', commit: committed.commit, reviewRounds, checks, rerun, comments, handoffs }, diffSummary: committed.diffSummary };
}

type Remembered = { readonly run: string; readonly workItem: WorkItem; readonly outcome: WorkItemOutcome; readonly diffSummary: string | undefined };

// History helps later work items but isn't needed for this one, so a failure to record is traced and the run carries on.
async function remember(history: WorkHistory, { run, workItem, outcome, diffSummary }: Remembered, trace: Tracer): Promise<void> {
  const analysers = [...new Set(workItem.findings.map((f) => f.analyser))];
  if (outcome.status === 'not-attempted' || analysers.length === 0) return;
  const step = { workItem: workItem.id, agent: 'orchestrator', step: 'history', versions: {}, toolCalls: [] } as const;
  try {
    await history.recordWorkItem({
      run,
      workItem: workItem.id,
      specialist: workItem.specialist,
      analysers,
      target: workItem.target,
      summary: workItemSummary(workItem),
      status: outcome.status,
      ...(diffSummary === undefined ? {} : { diffSummary }),
      reviewRounds: outcome.status === 'committed' ? outcome.reviewRounds : 0,
    });
  } catch {
    await trace({ ...step, result: 'failed' });
  }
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

const hasCommit = (outcomes: readonly WorkItemOutcome[], apiSnapshot: ApiSnapshotMove | undefined): boolean =>
  outcomes.some((outcome) => outcome.status === 'committed') || apiSnapshot?.commit !== undefined;

type ReportHeaders = { readonly server: string; readonly window?: AdaptReport['window']; readonly specReport?: SpecReport };

// buildWorkItems has validated every report, so this parse only reads their headers.
function reportHeaders(reports: readonly unknown[]): ReportHeaders {
  const parsed = reports.map(parseReport);
  const [first] = parsed;
  if (first === undefined) throw new InvalidReport('reports', 'at least one report is needed');
  const servers = new Set(parsed.map((report) => report.server));
  if (servers.size > 1) throw new InvalidReport('reports', `the reports are for more than one server: ${[...servers].join(', ')}`);
  const specReports = parsed.filter(isSpecReport);
  if (specReports.length > 1) throw new InvalidReport('reports', 'a run takes at most one spec report, for one new API spec');
  const window = parsed.find((report): report is AdaptReport => !isSpecReport(report))?.window;
  const [specReport] = specReports;
  return { server: first.server, ...(window === undefined ? {} : { window }), ...(specReport === undefined ? {} : { specReport }) };
}

type ApiSnapshotRequest = {
  readonly worktree: string;
  readonly specReport: SpecReport;
  readonly spec: string;
  readonly workItems: readonly WorkItem[];
  readonly outcomes: readonly WorkItemOutcome[];
  readonly needsPerson: readonly Finding[];
};

// The snapshot moves only once the server has caught up with every finding of the spec report. Otherwise it stays, so
// the spec agent reports the open findings again.
async function moveApiSnapshot(request: ApiSnapshotRequest, deps: Pick<RunCodeFactoryDeps, 'git'> & { readonly trace: Tracer }): Promise<ApiSnapshotMove> {
  const { worktree, specReport, spec, workItems, outcomes, needsPerson } = request;
  const resolvedWorkItems = new Set(outcomes.filter((o) => o.status === 'committed' || o.status === 'needs-person').map((o) => o.workItem));
  const resolved = new Set([...needsPerson, ...workItems.filter((w) => resolvedWorkItems.has(w.id)).flatMap((w) => w.findings)].map((f) => f.id));
  const versions = { from: specReport.spec.before, to: specReport.spec.after };
  const open = specReport.findings.map((f) => f.id).filter((id) => !resolved.has(id));
  if (open.length > 0) return { ...versions, moved: false, open };
  if ((await readApiSnapshot(worktree)) === spec) return { ...versions, moved: true, open };
  const snapshotTrace = { agent: 'orchestrator', step: 'api-snapshot', versions: {}, toolCalls: [] } as const;
  try {
    await writeApiSnapshot(worktree, spec);
    const commit = await deps.git.commit(worktree, `chore(api-snapshot): move to ${versions.to}\n\nEvery finding of the spec report was committed or left for a person.\n`);
    await deps.trace({ ...snapshotTrace, commit, result: 'passed' });
    return { ...versions, moved: true, open, commit };
  } catch (error) {
    await deps.trace({ ...snapshotTrace, result: 'failed' });
    throw error;
  }
}

// Merging the PR approves the new tools, so rug-pull doesn't flag our own change next run.
async function updateToolSnapshot(worktree: string, toolsBefore: readonly Tool[], deps: Pick<RunCodeFactoryDeps, 'tools' | 'clock'>): Promise<void> {
  if ((await readToolSnapshot(worktree)) === undefined) return;
  const tools = await deps.tools.listTools(worktree);
  if (canonicalJson(tools) === canonicalJson(toolsBefore)) return;
  await writeToolSnapshot(worktree, { approvedAt: deps.clock().toISOString(), tools });
}

const commitMessage = (workItem: WorkItem, reviewComment: WorkItemRequest['reviewComment']): string => {
  const { handoff, target, specialist, findings } = workItem;
  if (reviewComment !== undefined) return `fix(${target.name}): answer review comment ${reviewComment.id}\n\nReview comment: ${reviewComment.id} on ${reviewComment.path}\nSpecialist: ${specialist}\n`;
  if (handoff !== undefined) return `fix(${target.name}): follow-up to ${handoff.from}\n\nHandoff: ${handoff.reason}\nSpecialist: ${specialist}\n`;
  const analysers = [...new Set(findings.map((f) => f.analyser))].join(', ');
  return `fix(${target.name}): ${analysers}\n\nFindings:\n${findings.map((f) => `- ${f.title} (${f.id})`).join('\n')}\nSpecialist: ${specialist}\n`;
};

const hash = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);
