import type { Finding } from '../shared/index.js';
import type { RunBudget } from './budget.js';
import type { WorkItem } from './intake.js';
import type { ApiSnapshotMove, CodeFactoryRun, WorkItemOutcome } from './run-code-factory.js';

type Outcome<S extends WorkItemOutcome['status']> = Extract<WorkItemOutcome, { status: S }>;

const target = (finding: Pick<Finding, 'target'>): string => `${finding.target.kind} \`${finding.target.name}\``;

const findingLine = (finding: Finding): string => `- \`${finding.id}\` ${finding.analyser}: ${finding.title}`;

// The work item's id, specialist and target, and the work item that handed it off.
const workItemLabel = (id: string, workItem: WorkItem | undefined): string => {
  if (workItem === undefined) return `\`${id}\``;
  const handedOff = workItem.handoff === undefined ? '' : `, handed off by \`${workItem.handoff.from}\``;
  return `\`${id}\`, \`${workItem.specialist}\` on ${target(workItem)}${handedOff}`;
};

function apiSnapshotLines({ from, to, moved, open, commit }: ApiSnapshotMove): string[] {
  if (!moved) return [`\`api-snapshot.yaml\` stays at API version ${from}, not ${to}, so the spec agent reports these findings again:`, ...open.map((id) => `- \`${id}\``)];
  if (commit === undefined) return [`\`api-snapshot.yaml\` already holds API version ${to}.`];
  return [`\`api-snapshot.yaml\` moves from API version ${from} to ${to} in commit ${commit.slice(0, 7)}: every finding of the spec report was committed or left for a person.`];
}

const usd = (amount: number): string => `US$${amount.toFixed(2)}`;

function costLine({ cost }: CodeFactoryRun, { maxCostUsd }: Pick<RunBudget, 'maxCostUsd'>): string[] {
  const byAgent = Object.entries(cost.byAgent).map(([agent, amount]) => `${agent} ${usd(amount)}`);
  return byAgent.length === 0 ? [] : [`Model cost: ${usd(cost.totalUsd)} of ${usd(maxCostUsd)}: ${byAgent.join(', ')}.`];
}

export function renderPullRequest(run: CodeFactoryRun, budget: Pick<RunBudget, 'maxCostUsd'>): string {
  const workItems = new Map(run.workItems.map((workItem) => [workItem.id, workItem]));
  const withStatus = <S extends WorkItemOutcome['status']>(status: S): Outcome<S>[] =>
    run.outcomes.filter((outcome): outcome is Outcome<S> => outcome.status === status);

  const fixed = withStatus('committed').flatMap((outcome) => {
    const workItem = workItems.get(outcome.workItem);
    if (workItem === undefined) return [];
    const { handoff } = workItem;
    const { toConfirm } = outcome.rerun;
    const cleared = [...new Set(workItem.findings.filter((finding) => !toConfirm.includes(finding.id)).map((finding) => finding.analyser))];
    return [
      `### \`${workItem.specialist}\` on ${target(workItem)}, commit ${outcome.commit.slice(0, 7)}`,
      '',
      ...(handoff === undefined ? workItem.findings.map(findingLine) : [`- Handoff from \`${handoff.from}\`: ${handoff.reason}`]),
      '',
      `- Checks: ${outcome.checks.map((check) => `\`${check.command}\` ${check.passed ? 'passed' : 'failed'}`).join(', ')}`,
      ...(cleared.length === 0 ? [] : [`- Rerun of ${cleared.join(', ')}: no findings left on ${target(workItem)}`]),
      ...(toConfirm.length === 0 ? [] : [`- To be confirmed by the next adapt run, since their evidence is only logs: ${toConfirm.map((id) => `\`${id}\``).join(', ')}`]),
      ...outcome.comments.map((comment) => `- Reviewer: ${comment}`),
      ...outcome.handoffs.map((h) => `- Handed off to \`${h.specialist}\` on ${target(h)}: ${h.reason}`),
      '',
    ];
  });

  const forPerson = withStatus('needs-person').flatMap((outcome) => {
    const workItem = workItems.get(outcome.workItem);
    if (workItem === undefined) return [];
    const says = `\`${workItem.specialist}\` says: ${outcome.reason}`;
    if (workItem.findings.length === 0) return [`- ${workItemLabel(workItem.id, workItem)}. ${says}`];
    return workItem.findings.map((finding) => `${findingLine(finding)}, on ${target(finding)}. ${says}`);
  });

  const sections: [string, string[]][] = [
    ['API snapshot', run.apiSnapshot === undefined ? [] : apiSnapshotLines(run.apiSnapshot)],
    ['Skipped', run.skipped.map(({ finding, reason, pullRequest }) => `${findingLine(finding)}, on ${target(finding)}. ${reason === 'in-flight' ? `Already in open ${pullRequest}` : `A person closed ${pullRequest} without merging it`}`)],
    ['Left for a person', [...run.needsPerson.map((finding) => `${findingLine(finding)}, on ${target(finding)}. ${finding.suggestion}`), ...forPerson]],
    [
      'Dead-lettered work items',
      withStatus('dead-lettered').map((outcome) => `- ${workItemLabel(outcome.workItem, workItems.get(outcome.workItem))}: ${outcome.agent} failed at ${outcome.step}. ${outcome.reason}`),
    ],
    [
      'Not attempted',
      withStatus('not-attempted').flatMap((outcome) => {
        const workItem = workItems.get(outcome.workItem);
        return [`- ${workItemLabel(outcome.workItem, workItem)}: ${outcome.reason}`, ...(workItem?.findings ?? []).map((finding) => `  ${findingLine(finding)}`)];
      }),
    ],
    ['Report dead letters', run.deadLetters.map((d) => `- \`${d.id}\` ${d.analyser} (${d.method}): ${d.reason}. Its findings may be missing`)],
  ];

  return [
    `The code factory's changes for \`${run.server}\`, one commit per work item. Review each commit before merging.`,
    '',
    '## Fixed',
    '',
    ...fixed,
    ...sections.flatMap(([heading, lines]) => (lines.length === 0 ? [] : [`## ${heading}`, '', ...lines, ''])),
    ...costLine(run, budget),
  ].join('\n').trimEnd() + '\n';
}
