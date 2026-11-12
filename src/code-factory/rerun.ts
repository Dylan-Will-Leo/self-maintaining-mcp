import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import {
  type AdaptReport,
  type AdaptSettings,
  createMemoryDeadLetterSink,
  defaultAnalysers,
  runAdapt,
  type UsageEvent,
} from '../mcp/index.js';
import type { Clock, Finding } from '../shared/index.js';
import type { WorkItem } from './intake.js';
import { readRepoConfig, readRepoSource } from './repo-config.js';

export type ToolLister = { listTools(worktree: string): Promise<Tool[]> };

// What a rerun needs that the worktree doesn't hold. The usage log is the one the report was built from.
export type AdaptRerunDeps = { readonly settings: AdaptSettings; readonly model: BaseChatModel; readonly events: readonly UsageEvent[] };

export type RerunResult = {
  readonly analysers: readonly string[];
  readonly remaining: readonly string[];  // ids of findings the rerun still reports on the target
  readonly toConfirm: readonly string[];  // ids of logs-only findings, which the old usage log can't clear
};

export type RerunDeps = {
  readonly tools: ToolLister;
  readonly adapt: AdaptRerunDeps;
  readonly window: AdaptReport['window'];
  readonly clock: Clock;
};

export async function rerunAnalysers(worktree: string, workItem: WorkItem, deps: RerunDeps): Promise<RerunResult> {
  const names = new Set(workItem.findings.map((f) => f.analyser));
  const [tools, repoConfig, source] = await Promise.all([deps.tools.listTools(worktree), readRepoConfig(worktree), readRepoSource(worktree)]);
  const report = await runAdapt(
    { window: deps.window, tools, events: deps.adapt.events, ...repoConfig, source },
    {
      settings: deps.adapt.settings,
      analysers: defaultAnalysers(deps.adapt.settings).filter((analyser) => names.has(analyser.name)),
      clock: deps.clock,
      model: deps.adapt.model,
      deadLetters: createMemoryDeadLetterSink(),
    },
  );
  // A failed analyser reports no findings, which would read as a fix.
  if (report.deadLetters.length > 0) {
    throw new Error(`the rerun failed: ${report.deadLetters.map((d) => `${d.analyser} ${d.method}: ${d.reason}`).join('; ')}`);
  }
  return compareRerun(workItem, report.findings);
}

// A logs-only finding the rerun no longer reports is cleared: with the same log, only a change to its target can drop it.
export function compareRerun(workItem: Pick<WorkItem, 'target' | 'findings'>, rerun: readonly Finding[]): RerunResult {
  const exempt = new Set(workItem.findings.filter(isLogsOnly).map((f) => f.id));
  const reported = rerun.filter((f) => isSameTarget(f.target, workItem.target)).map((f) => f.id);
  return {
    analysers: [...new Set(workItem.findings.map((f) => f.analyser))],
    remaining: reported.filter((id) => !exempt.has(id)),
    toConfirm: reported.filter((id) => exempt.has(id)),
  };
}

const isLogsOnly = (finding: Finding): boolean => finding.evidence.every((e) => e.source === 'logs');

const isSameTarget = (a: Finding['target'], b: Finding['target']): boolean => a.kind === b.kind && a.name === b.name;
