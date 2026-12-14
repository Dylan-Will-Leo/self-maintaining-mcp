import { describe, expect, it } from 'vitest';
import { loadReportFixture } from '../../test/fixtures.js';
import { buildWorkItems } from './intake.js';
import { renderPullRequest } from './render-pull-request.js';
import type { CodeFactoryRun } from './run-code-factory.js';

const looseSchema = await loadReportFixture('loose-schema');
const intake = buildWorkItems([looseSchema]);
const [workItem] = intake.workItems;
if (workItem === undefined) expect.fail('reports/loose-schema.json gives no work item');
const [toolSchemaFinding] = workItem.findings;
if (toolSchemaFinding === undefined) expect.fail('the reports/loose-schema.json work item has no finding');

const aRun = (overrides: Partial<CodeFactoryRun> = {}): CodeFactoryRun => ({
  id: 'run0000000000000',
  server: 'orders',
  branch: 'code-factory/orders-2026-10-01',
  workItems: intake.workItems,
  outcomes: [
    {
      workItem: workItem.id,
      status: 'committed',
      commit: '0123456789abcdef0123456789abcdef01234567',
      reviewRounds: 1,
      checks: [
        { command: 'npm test', passed: true },
        { command: 'npm run lint', passed: true },
        { command: 'npm run typecheck', passed: true },
      ],
      rerun: { analysers: ['tool-schema'], remaining: [], toConfirm: [] },
      comments: ['Types status and marks list_orders read-only.'],
      handoffs: [],
    },
  ],
  needsPerson: intake.needsPerson,
  skipped: [],
  deadLetters: [],
  cost: { totalUsd: 0, inputTokens: 0, outputTokens: 0, byAgent: {}, byWorkItem: {} },
  ...overrides,
});

const render = (run: CodeFactoryRun): string => renderPullRequest(run, { maxCostUsd: 5 });

describe('renderPullRequest', () => {
  it('renderPullRequest_committedWorkItem_listsFixedFindingsAndThoseLeftForAPerson', () => {
    expect(render(aRun())).toMatchInlineSnapshot(`
      "The code factory's changes for \`orders\`, one commit per work item. Review each commit before merging.

      ## Fixed

      ### \`tool-design\` on tool \`list_orders\`, commit 0123456

      - \`3ab4863a3b93ac58\` tool-schema: list_orders has 2 schema problems

      - Checks: \`npm test\` passed, \`npm run lint\` passed, \`npm run typecheck\` passed
      - Rerun of tool-schema: no findings left on tool \`list_orders\`
      - Reviewer: Types status and marks list_orders read-only.

      ## Left for a person

      - \`8ac9ff283749f5e1\` rug-pull: list_orders changed since the tool snapshot approved 2026-08-15T00:00:00Z, on tool \`list_orders\`. Review the change to list_orders, then re-approve the tool snapshot or roll the tool back.
      "
    `);
  });

  it('renderPullRequest_logsOnlyFindingDeadLetteredWorkItemAndReportDeadLetter_listsEach', () => {
    const target = { kind: 'tool' as const, name: 'delete_order' };
    const logsOnly = { ...toolSchemaFinding, id: 'logs0000000000aa', analyser: 'unused-tools', target, evidence: [{ source: 'logs' as const, ref: 'delete_order', detail: 'delete_order was never called' }] };
    const unusedTool = { ...workItem, id: 'other00000000000', target, findings: [logsOnly] };
    const run = aRun({
      workItems: [workItem, unusedTool],
      outcomes: [
        { workItem: workItem.id, status: 'dead-lettered', agent: 'reviewer', step: 'review', deadLetter: 'dead000000000000', reason: 'src/server.ts:50 keeps the old check.' },
        {
          workItem: unusedTool.id,
          status: 'committed',
          commit: 'fedcba9876543210fedcba9876543210fedcba98',
          reviewRounds: 1,
          checks: [],
          rerun: { analysers: ['unused-tools'], remaining: [], toConfirm: ['logs0000000000aa'] },
          comments: [],
          handoffs: [],
        },
      ],
      needsPerson: [],
      deadLetters: [{ analyser: 'tool-naming', method: 'model', id: 'letter0000000000', reason: 'invalid output' }],
    });

    const body = render(run);

    expect(body).toContain('To be confirmed by the next adapt run, since their evidence is only logs: `logs0000000000aa`');
    expect(body).not.toContain('Rerun of unused-tools');
    expect(body).toContain('## Dead-lettered work items');
    expect(body).toContain(`- \`${workItem.id}\`, \`tool-design\` on tool \`list_orders\`: reviewer failed at review. src/server.ts:50 keeps the old check.`);
    expect(body).toContain('- `letter0000000000` tool-naming (model): invalid output. Its findings may be missing');
    expect(body).not.toContain('## Left for a person');
  });

  it('renderPullRequest_skippedFindings_listsEachWithItsPullRequest', () => {
    const pullRequest = 'https://github.example/acme/orders-mcp/pull/1';
    const body = render(aRun({ skipped: [{ finding: toolSchemaFinding, reason: 'rejected', pullRequest }, { finding: { ...toolSchemaFinding, id: 'finding-b' }, reason: 'in-flight', pullRequest }] }));

    expect(body).toContain(
      `## Skipped\n\n- \`3ab4863a3b93ac58\` tool-schema: list_orders has 2 schema problems, on tool \`list_orders\`. A person closed ${pullRequest} without merging it\n- \`finding-b\` tool-schema: list_orders has 2 schema problems, on tool \`list_orders\`. Already in open ${pullRequest}\n`,
    );
  });

  it('renderPullRequest_noSkippedFindings_hasNoSkippedSection', () => {
    expect(render(aRun())).not.toContain('## Skipped');
  });

  it('renderPullRequest_needsPersonWorkItem_listsItsFindingsWithTheReason', () => {
    const body = render(aRun({ outcomes: [{ workItem: workItem.id, status: 'needs-person', reason: 'Typing status would break a client that sends "Open".' }], needsPerson: [] }));

    expect(body).toContain(
      '## Left for a person\n\n- `3ab4863a3b93ac58` tool-schema: list_orders has 2 schema problems, on tool `list_orders`. `tool-design` says: Typing status would break a client that sends "Open".',
    );
  });

  it('renderPullRequest_notAttemptedWorkItem_listsItAndItsFindings', () => {
    const body = render(aRun({ outcomes: [{ workItem: workItem.id, status: 'not-attempted', reason: 'the run started its maximum of 10 work items' }] }));

    expect(body).toContain(
      `## Not attempted\n\n- \`${workItem.id}\`, \`tool-design\` on tool \`list_orders\`: the run started its maximum of 10 work items\n  - \`3ab4863a3b93ac58\` tool-schema: list_orders has 2 schema problems`,
    );
  });

  it('renderPullRequest_handoffWithCommittedAndDeadLetteredFollowUps_listsEach', () => {
    const reason = 'get_order.orderId should take the ord_ pattern, like list_orders now types status.';
    const followUp = { id: 'follow0000000000', specialist: 'security-hardening' as const, target: { kind: 'tool' as const, name: 'get_order' }, findings: [], urgency: 'low' as const, handoff: { from: workItem.id, reason } };
    const failedFollowUp = { ...followUp, id: 'follow1111111111', target: { kind: 'tool' as const, name: 'delete_order' } };
    const [committed] = aRun().outcomes;
    if (committed?.status !== 'committed') expect.fail('aRun has no committed outcome');
    const handoff = { specialist: 'security-hardening' as const, target: followUp.target, reason };

    const body = render(
      aRun({
        workItems: [workItem, followUp, failedFollowUp],
        outcomes: [
          { ...committed, handoffs: [handoff, { ...handoff, target: failedFollowUp.target }] },
          { ...committed, workItem: followUp.id, commit: 'abcdef0123456789abcdef0123456789abcdef01', rerun: { analysers: [], remaining: [], toConfirm: [] }, comments: [] },
          { workItem: failedFollowUp.id, status: 'dead-lettered', agent: 'security-hardening', step: 'change', deadLetter: 'dead000000000000', reason: 'npm test still fails' },
        ],
      }),
    );

    expect(body).toContain(`- Handed off to \`security-hardening\` on tool \`get_order\`: ${reason}`);
    expect(body).toContain(`### \`security-hardening\` on tool \`get_order\`, commit abcdef0\n\n- Handoff from \`${workItem.id}\`: ${reason}`);
    expect(body).toContain(`- \`follow1111111111\`, \`security-hardening\` on tool \`delete_order\`, handed off by \`${workItem.id}\`: security-hardening failed at change. npm test still fails`);
  });

  it('renderPullRequest_apiSnapshotMoved_saysToWhichVersionAndInWhichCommit', () => {
    const body = render(aRun({ apiSnapshot: { from: '1.0.0', to: '2.0.0', moved: true, open: [], commit: 'fedcba9876543210fedcba9876543210fedcba98' } }));

    expect(body).toContain('## API snapshot\n\n`api-snapshot.yaml` moves from API version 1.0.0 to 2.0.0 in commit fedcba9: every finding of the spec report was committed or left for a person.\n');
  });

  it('renderPullRequest_apiSnapshotNotMoved_listsTheOpenFindings', () => {
    const body = render(aRun({ apiSnapshot: { from: '1.0.0', to: '2.0.0', moved: false, open: ['f8af040c38773d9f'] } }));

    expect(body).toContain('## API snapshot\n\n`api-snapshot.yaml` stays at API version 1.0.0, not 2.0.0, so the spec agent reports these findings again:\n- `f8af040c38773d9f`\n');
  });

  it('renderPullRequest_noSpecReport_hasNoApiSnapshotSection', () => {
    expect(render(aRun())).not.toContain('API snapshot');
  });

  it('renderPullRequest_modelCalls_endsWithTheCostInCentsSplitByAgent', () => {
    const cost = { totalUsd: 0.12345, inputTokens: 30_000, outputTokens: 6_000, byAgent: { tester: 0.02, 'tool-design': 0.03345, reviewer: 0.07 }, byWorkItem: { [workItem.id]: 0.12345 } };

    expect(render(aRun({ cost }))).toMatch(/\n\nModel cost: US\$0\.12 of US\$5\.00: tester US\$0\.02, tool-design US\$0\.03, reviewer US\$0\.07\.\n$/);
  });

  it('renderPullRequest_noModelCalls_hasNoCostLine', () => {
    expect(render(aRun())).not.toContain('Model cost');
  });
});
