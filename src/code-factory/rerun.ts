import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { loadSpec, phase1SpecAnalysers, runSpecAgent, type SpecSettings } from '../api/index.js';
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
import { readApiBindings, readRepoConfig, readRepoSource } from './repo-config.js';
import { isApiSpecialist } from './routing.js';

export type ToolLister = { listTools(worktree: string): Promise<Tool[]> };

// What a rerun needs that the worktree doesn't hold. The usage log is the one the report was built from.
export type AdaptRerunDeps = { readonly settings: AdaptSettings; readonly model: BaseChatModel; readonly events: readonly UsageEvent[] };

// The new API spec, as text: the spec report's `after`, and the settings the report was built with.
export type ApiRerunDeps = { readonly spec: string; readonly settings: SpecSettings };

export type RerunResult = {
  readonly analysers: readonly string[];
  readonly remaining: readonly string[];  // ids of findings the rerun still reports on the target
  readonly toConfirm: readonly string[];  // ids of logs-only findings, which the old usage log can't clear
};

export type RerunDeps = {
  readonly server: string;
  readonly tools: ToolLister;
  readonly adapt: AdaptRerunDeps;
  readonly window?: AdaptReport['window'];  // from the adapt report. None in a run with only spec reports
  readonly api?: ApiRerunDeps;  // only in a run with a spec report
  readonly clock: Clock;
};

export async function rerunAnalysers(worktree: string, workItem: WorkItem, deps: RerunDeps): Promise<RerunResult> {
  return isApiSpecialist(workItem.specialist) ? rerunSpecAgent(worktree, workItem, deps) : rerunAdapt(worktree, workItem, deps);
}

async function rerunAdapt(worktree: string, workItem: WorkItem, deps: RerunDeps): Promise<RerunResult> {
  if (deps.window === undefined) throw new Error('the rerun needs the window of an adapt report');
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

// The snapshot moves to the new spec once the server has caught up, so the rerun checks the server against the new spec
// alone. No spec change is left to report, but a binding to a removed or renamed operation throws InvalidBindings.
async function rerunSpecAgent(worktree: string, workItem: WorkItem, deps: RerunDeps): Promise<RerunResult> {
  if (deps.api === undefined) throw new Error('the rerun needs the new API spec');
  const names = new Set(workItem.findings.map((f) => f.analyser));
  const [tools, bindings, spec] = await Promise.all([deps.tools.listTools(worktree), readApiBindings(worktree), loadSpec(deps.api.spec)]);
  const report = await runSpecAgent(
    { server: deps.server, before: spec, after: spec, observations: [], bindings, tools },
    {
      settings: deps.api.settings,
      analysers: phase1SpecAnalysers(deps.api.settings).filter((analyser) => names.has(analyser.name)),
      clock: deps.clock,
      model: deps.adapt.model,
      deadLetters: createMemoryDeadLetterSink(),
    },
  );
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
