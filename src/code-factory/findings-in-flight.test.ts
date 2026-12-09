import { describe, expect, it } from 'vitest';
import { loadReportFixture } from '../../test/fixtures.js';
import { type EarlierRun, findingsToSkip } from './findings-in-flight.js';
import { buildWorkItems } from './intake.js';

const [workItem] = buildWorkItems([await loadReportFixture('loose-schema')]).workItems;
if (workItem === undefined) throw new Error('reports/loose-schema.json gives no work item');
const findingIds = workItem.findings.map((finding) => finding.id);

const aRun = (pullRequest: string | undefined, status: string): EarlierRun => ({
  ...(pullRequest === undefined ? {} : { pullRequest }),
  workItems: [workItem],
  outcomes: [{ workItem: workItem.id, status }],
});

const PR = 'https://github.example/acme/orders-mcp/pull/1';
const OTHER_PR = 'https://github.example/acme/orders-mcp/pull/2';

describe('findingsToSkip', () => {
  it.each([
    ['open', 'in-flight'],
    ['closed', 'rejected'],
  ] as const)('findingsToSkip_committedInA %s PR_skipsItsFindingsAs %s', (state, reason) => {
    const skip = findingsToSkip([aRun(PR, 'committed')], new Map([[PR, state]]), { includeRejected: false });

    expect([...skip]).toEqual(findingIds.map((id) => [id, { reason, pullRequest: PR }]));
  });

  it('findingsToSkip_committedInAMergedPR_skipsNothing', () => {
    expect(findingsToSkip([aRun(PR, 'committed')], new Map([[PR, 'merged']]), { includeRejected: false }).size).toBe(0);
  });

  it('findingsToSkip_closedPRWithIncludeRejected_skipsNothing', () => {
    expect(findingsToSkip([aRun(PR, 'committed')], new Map([[PR, 'closed']]), { includeRejected: true }).size).toBe(0);
  });

  it.each(['dead-lettered', 'needs-person', 'not-attempted'])('findingsToSkip_workItem %s in an open PR_skipsNothing', (status) => {
    expect(findingsToSkip([aRun(PR, status)], new Map([[PR, 'open']]), { includeRejected: false }).size).toBe(0);
  });

  it('findingsToSkip_runWithNoPullRequest_skipsNothing', () => {
    expect(findingsToSkip([aRun(undefined, 'committed')], new Map(), { includeRejected: false }).size).toBe(0);
  });

  it('findingsToSkip_rejectedThenInFlight_keepsInFlight', () => {
    const skip = findingsToSkip([aRun(OTHER_PR, 'committed'), aRun(PR, 'committed')], new Map([[OTHER_PR, 'open'], [PR, 'closed']]), { includeRejected: false });

    expect(skip.get(findingIds[0] ?? '')).toEqual({ reason: 'in-flight', pullRequest: OTHER_PR });
  });
});
