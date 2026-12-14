import type { MemoryAgent } from './memory-store.js';
import { MemoryAgentSchema } from './memory-store.js';
import type { Trace } from './trace.js';

export type AgentScore = {
  readonly agent: MemoryAgent;
  readonly skillVersion: number;
  readonly lessonsVersion: number;
  readonly workItems: number;
  readonly committed: number;
  readonly needsPerson: number;
  readonly deadLettered: number;
  readonly closed: number;  // of committed, those whose PR has closed
  readonly merged: number;  // of closed
  readonly meanReviewRounds: number;  // over committed work items, 0 when none committed
  readonly costPerCommittedUsd?: number;  // the agent's model cost over every work item, per committed one. Unset when none committed
};

export type ScoreWindow = { readonly from?: string; readonly to?: string };

type Status = 'committed' | 'needs-person' | 'dead-lettered' | 'unfinished';

type Row = { -readonly [K in keyof Omit<AgentScore, 'costPerCommittedUsd'>]: AgentScore[K] } & { reviewRounds: number; costUsd: number };

// A work item counts in the window it started in, with every trace it has, so an outcome recorded later still counts. Each
// agent that loaded memory for it scores it at the skill and lessons versions it loaded. A revision is its own work item.
export function scoreAgents(traces: readonly Trace[], window: ScoreWindow = {}): AgentScore[] {
  const groups = new Map<string, Trace[]>();
  for (const trace of traces) {
    if (trace.workItem === undefined) continue;
    const key = `${trace.run}/${trace.workItem}`;
    groups.set(key, [...(groups.get(key) ?? []), trace]);
  }
  const rows = new Map<string, Row>();
  for (const group of groups.values()) {
    const started = group.filter((trace) => trace.outcome === undefined).map((trace) => trace.ts).toSorted()[0];
    if (started === undefined || (window.from !== undefined && started < window.from) || (window.to !== undefined && started > window.to)) continue;
    const status = statusOf(group);
    const outcome = group.find((trace) => trace.outcome !== undefined)?.outcome;
    const reviewRounds = group.filter((trace) => trace.step === 'review' && (trace.result === 'approved' || trace.result === 'changes-requested')).length;
    for (const [agent, own] of byAgent(group)) {
      const { skill, lessons } = own.find((trace) => trace.versions.skill !== undefined && trace.versions.lessons !== undefined)?.versions ?? {};
      if (skill === undefined || lessons === undefined) continue;
      const key = `${agent}/${skill}/${lessons}`;
      const row: Row = rows.get(key) ?? { agent, skillVersion: skill, lessonsVersion: lessons, workItems: 0, committed: 0, needsPerson: 0, deadLettered: 0, closed: 0, merged: 0, meanReviewRounds: 0, reviewRounds: 0, costUsd: 0 };
      row.workItems += 1;
      row.costUsd += own.reduce((sum, trace) => sum + (trace.costUsd ?? 0), 0);
      if (status === 'committed') {
        row.committed += 1;
        row.reviewRounds += reviewRounds;
        if (outcome !== undefined) row.closed += 1;
        if (outcome?.pr === 'merged') row.merged += 1;
      } else if (status === 'needs-person') row.needsPerson += 1;
      else if (status === 'dead-lettered') row.deadLettered += 1;
      rows.set(key, row);
    }
  }
  return [...rows.values()]
    .map(({ reviewRounds, costUsd, ...row }): AgentScore => ({
      ...row,
      meanReviewRounds: row.committed === 0 ? 0 : reviewRounds / row.committed,
      ...(row.committed === 0 ? {} : { costPerCommittedUsd: costUsd / row.committed }),
    }))
    .toSorted((a, b) => a.agent.localeCompare(b.agent) || a.skillVersion - b.skillVersion || a.lessonsVersion - b.lessonsVersion);
}

function statusOf(group: readonly Trace[]): Status {
  if (group.some((trace) => trace.outcome !== undefined || (trace.step === 'commit' && trace.result === 'passed'))) return 'committed';
  if (group.some((trace) => trace.result === 'needs-person')) return 'needs-person';
  if (group.some((trace) => trace.result === 'failed')) return 'dead-lettered';
  return 'unfinished';
}

function byAgent(group: readonly Trace[]): Map<MemoryAgent, Trace[]> {
  const agents = new Map<MemoryAgent, Trace[]>();
  for (const trace of group) {
    const agent = MemoryAgentSchema.safeParse(trace.agent);
    if (agent.success) agents.set(agent.data, [...(agents.get(agent.data) ?? []), trace]);
  }
  return agents;
}

/** A Markdown table of the scores, for a PR body. */
export function renderScorecard(scores: readonly AgentScore[]): string {
  const header = ['| Agent | Skill | Lessons | Work items | Committed | Merged of closed | Review rounds | Needs a person | Dead-lettered | Cost per commit |', '|---|---|---|---|---|---|---|---|---|---|'];
  const rows = scores.map(
    (s) =>
      `| \`${s.agent}\` | ${s.skillVersion} | ${s.lessonsVersion} | ${s.workItems} | ${s.committed} | ${s.merged} of ${s.closed} | ${s.meanReviewRounds.toFixed(1)} | ${s.needsPerson} | ${s.deadLettered} | ${s.costPerCommittedUsd === undefined ? 'none' : `US$${s.costPerCommittedUsd.toFixed(2)}`} |`,
  );
  return [...header, ...rows].join('\n');
}
