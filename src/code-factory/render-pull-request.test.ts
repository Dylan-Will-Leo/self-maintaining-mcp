import { describe, expect, it } from 'vitest';
import { loadReportFixture } from '../../test/fixtures.js';
import { buildWorkItems } from './intake.js';
import { renderPullRequest } from './render-pull-request.js';
import type { CodeFactoryRun } from './run-code-factory.js';

const looseSchema = await loadReportFixture('loose-schema');
const intake = buildWorkItems([looseSchema]);
const [workItem] = intake.workItems;
if (workItem === undefined) expect.fail('reports/loose-schema.json gives no work item');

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
    },
  ],
  needsPerson: intake.needsPerson,
  deadLetters: [],
  ...overrides,
});

describe('renderPullRequest', () => {
  it('renderPullRequest_committedWorkItem_listsFixedFindingsAndThoseLeftForAPerson', () => {
    expect(renderPullRequest(aRun())).toMatchInlineSnapshot(`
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
    const unusedTool = { ...workItem, id: 'other00000000000', target: { kind: 'tool' as const, name: 'delete_order' } };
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
        },
      ],
      needsPerson: [],
      deadLetters: [{ analyser: 'tool-naming', method: 'model', id: 'letter0000000000', reason: 'invalid output' }],
    });

    const body = renderPullRequest(run);

    expect(body).toContain('To be confirmed by the next adapt run, since their evidence is only logs: `logs0000000000aa`');
    expect(body).toContain('## Dead-lettered work items');
    expect(body).toContain(`- \`${workItem.id}\`, \`tool-design\` on tool \`list_orders\`: reviewer failed at review. src/server.ts:50 keeps the old check.`);
    expect(body).toContain('- `letter0000000000` tool-naming (model): invalid output. Its findings may be missing');
    expect(body).not.toContain('## Left for a person');
  });
});
