import type { Finding } from '../shared/index.js';
import type { CodeFactoryRun, WorkItemOutcome } from './run-code-factory.js';

type Committed = Extract<WorkItemOutcome, { status: 'committed' }>;
type DeadLettered = Extract<WorkItemOutcome, { status: 'dead-lettered' }>;

const target = (finding: Pick<Finding, 'target'>): string => `${finding.target.kind} \`${finding.target.name}\``;

const findingLine = (finding: Finding): string => `- \`${finding.id}\` ${finding.analyser}: ${finding.title}`;

export function renderPullRequest(run: CodeFactoryRun): string {
  const workItems = new Map(run.workItems.map((workItem) => [workItem.id, workItem]));
  const committed = run.outcomes.filter((outcome): outcome is Committed => outcome.status === 'committed');
  const deadLettered = run.outcomes.filter((outcome): outcome is DeadLettered => outcome.status === 'dead-lettered');

  const fixed = committed.flatMap((outcome) => {
    const workItem = workItems.get(outcome.workItem);
    if (workItem === undefined) return [];
    const toConfirm = outcome.rerun.toConfirm.length === 0 ? [] : [`- To be confirmed by the next adapt run, since their evidence is only logs: ${outcome.rerun.toConfirm.map((id) => `\`${id}\``).join(', ')}`];
    return [
      `### \`${workItem.specialist}\` on ${target(workItem)}, commit ${outcome.commit.slice(0, 7)}`,
      '',
      ...workItem.findings.map(findingLine),
      '',
      `- Checks: ${outcome.checks.map((check) => `\`${check.command}\` ${check.passed ? 'passed' : 'failed'}`).join(', ')}`,
      `- Rerun of ${outcome.rerun.analysers.join(', ')}: no findings left on ${target(workItem)}`,
      ...toConfirm,
      ...outcome.comments.map((comment) => `- Reviewer: ${comment}`),
      '',
    ];
  });

  const sections: [string, string[]][] = [
    ['Left for a person', run.needsPerson.map((finding) => `${findingLine(finding)}, on ${target(finding)}. ${finding.suggestion}`)],
    [
      'Dead-lettered work items',
      deadLettered.map((outcome) => {
        const workItem = workItems.get(outcome.workItem);
        const on = workItem === undefined ? '' : `, \`${workItem.specialist}\` on ${target(workItem)}`;
        return `- \`${outcome.workItem}\`${on}: ${outcome.agent} failed at ${outcome.step}. ${outcome.reason}`;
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
  ].join('\n').trimEnd() + '\n';
}
