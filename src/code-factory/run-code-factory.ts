import { createHash } from 'node:crypto';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { type BaseCheckpointSaver, MemorySaver } from '@langchain/langgraph';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { type AdaptReport, AdaptReportSchema, type ReportDeadLetter } from '../mcp/index.js';
import { canonicalJson, type Clock, errorReason, type Finding } from '../shared/index.js';
import type { GitClient, Run } from './git-client.js';
import type { GitHubClient } from './github-client.js';
import { buildWorkItems, InvalidReport, type WorkItem } from './intake.js';
import type { MemoryAgent, MemoryStore } from './memory-store.js';
import { renderPullRequest } from './render-pull-request.js';
import { readToolSnapshot, writeToolSnapshot } from './repo-config.js';
import type { AdaptRerunDeps, RerunResult, ToolLister } from './rerun.js';
import { createWorkspaceTools } from './tools.js';
import type { AgentName } from './routing.js';
import { type CheckResult, runWorkItem, type WorkItemDeps, type WorkItemRequest } from './work-item-graph.js';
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
    }
  | { readonly workItem: string; readonly status: 'dead-lettered'; readonly agent: AgentName; readonly step: string; readonly deadLetter: string; readonly reason: string };

export type CodeFactoryRun = {
  readonly id: string;
  readonly server: string;
  readonly branch: string;
  readonly workItems: readonly WorkItem[];
  readonly outcomes: readonly WorkItemOutcome[];
  readonly needsPerson: readonly Finding[];
  readonly deadLetters: readonly ReportDeadLetter[];  // the reports' own
  readonly pullRequest?: string;
};

export type RunCodeFactoryInput = { readonly reports: readonly unknown[]; readonly repo: string; readonly githubRepo: string };

export type RunCodeFactoryDeps = {
  readonly models: Readonly<Record<MemoryAgent, BaseChatModel>>;
  readonly run: Run;
  readonly git: GitClient;
  readonly github: GitHubClient;
  readonly memory: MemoryStore;
  readonly tools: ToolLister;
  readonly adapt: AdaptRerunDeps;
  readonly clock: Clock;
  readonly checkpointer?: BaseCheckpointSaver;
};

export async function runCodeFactory({ reports, repo, githubRepo }: RunCodeFactoryInput, deps: RunCodeFactoryDeps): Promise<CodeFactoryRun> {
  const intake = buildWorkItems(reports);
  const { server, window } = firstReport(reports);
  const startedAt = deps.clock();
  const id = hash(`${server}:${startedAt.toISOString()}`);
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

  const { worktree, branch } = await openWorkspace({ repo, server }, deps);
  const outcomes: WorkItemOutcome[] = [];
  try {
    const workItemDeps = {
      models: deps.models,
      memory: deps.memory,
      git: deps.git,
      workspace: await createWorkspaceTools(worktree, deps.run),
      rerun: { tools: deps.tools, adapt: deps.adapt, window, clock: deps.clock },
      checkpointer: deps.checkpointer ?? new MemorySaver(),
    };
    for (const workItem of intake.workItems) outcomes.push(await runOne({ run: id, server, worktree, workItem }, workItemDeps, deps));
    if (hasCommit(outcomes)) await deps.git.push(worktree, branch);
  } finally {
    await deps.git.removeWorktree(repo, worktree);
    // A branch with commits is kept even when pushing fails, so no work is lost. The next run takes a new branch name.
    if (!hasCommit(outcomes)) await deps.git.deleteBranch(repo, branch);
  }

  const finished = { ...run, branch, outcomes };
  if (!hasCommit(outcomes)) return finished;
  const committed = outcomes.filter((outcome) => outcome.status === 'committed').length;
  const pullRequest = await deps.github.openPullRequest({
    repo: githubRepo,
    branch,
    title: `code-factory: ${committed} ${committed === 1 ? 'fix' : 'fixes'} for ${server}`,
    body: renderPullRequest(finished),
  });
  return { ...finished, pullRequest };
}

// Commits a work item that passed, or resets the worktree and dead-letters it. Nothing a work item does fails the run.
async function runOne(request: WorkItemRequest, workItemDeps: WorkItemDeps, deps: RunCodeFactoryDeps): Promise<WorkItemOutcome> {
  const { run, worktree, workItem } = request;
  const deadLettered = async ({ agent, step, reason }: { agent: AgentName; step: string; reason: string }): Promise<WorkItemOutcome> => {
    await deps.git.reset(worktree);
    return { workItem: workItem.id, status: 'dead-lettered', agent, step, deadLetter: hash(`${run}:${workItem.id}:${agent}:${step}`), reason };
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
  try {
    await updateToolSnapshot(worktree, toolsBefore, deps);
    const commit = await deps.git.commit(worktree, commitMessage(workItem));
    return { workItem: workItem.id, status: 'committed', commit, reviewRounds: 1, checks: result.checks, rerun: result.rerun, comments: result.comments };
  } catch (error) {
    return orchestrator('commit', error);
  }
}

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
  const analysers = [...new Set(workItem.findings.map((f) => f.analyser))].join(', ');
  return `fix(${workItem.target.name}): ${analysers}\n\nFindings: ${workItem.findings.map((f) => f.id).join(', ')}\nSpecialist: ${workItem.specialist}\n`;
};

const hash = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);
