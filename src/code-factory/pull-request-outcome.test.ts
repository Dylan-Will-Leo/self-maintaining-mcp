import { describe, expect, it } from 'vitest';
import { createFakeGitHub, type FakeGitHub } from '../../test/fake-github.js';
import { loadAdaptSettingsFixture } from '../../test/fixtures.js';
import { PullRequestRunSchema, recordPullRequestOutcome } from './pull-request-outcome.js';
import type { CodeFactoryRun, WorkItemOutcome } from './run-code-factory.js';
import { createMemoryTraceSink, type MemoryTraceSink } from './trace.js';

const clock = () => new Date('2026-10-08T12:00:00.000Z');
const { analysers } = await loadAdaptSettingsFixture();
const rules = analysers['secret-exposure'];

const aCommitted = (workItem: string, commit: string): WorkItemOutcome => ({
  workItem,
  status: 'committed',
  commit,
  reviewRounds: 1,
  checks: [],
  rerun: { analysers: ['tool-schema'], remaining: [], toConfirm: [] },
  comments: [],
  handoffs: [],
});

async function aRunWithPullRequest(github: FakeGitHub): Promise<CodeFactoryRun> {
  const pullRequest = await github.openPullRequest({ repo: 'fake-org/orders-mcp', base: 'main', branch: 'code-factory/orders-2026-10-01', title: 'code-factory: 2 fixes for orders', body: '' });
  return {
    id: 'a1b2c3d4e5f60718',
    server: 'orders',
    branch: 'code-factory/orders-2026-10-01',
    workItems: [],
    outcomes: [aCommitted('w1', 'c1'), { workItem: 'w2', status: 'needs-person', reason: 'a person must decide' }, aCommitted('w3', 'c3')],
    needsPerson: [],
    skipped: [],
    deadLetters: [],
    cost: { totalUsd: 0, inputTokens: 0, outputTokens: 0, byAgent: {}, byWorkItem: {} },
    pullRequest,
  };
}

const record = (run: CodeFactoryRun, github: FakeGitHub, traces: MemoryTraceSink = createMemoryTraceSink()) => recordPullRequestOutcome(run, { github, traces, clock, rules });

describe('recordPullRequestOutcome', () => {
  it('recordPullRequestOutcome_mergedPullRequest_writesOneOutcomeTracePerCommitWithOnlyItsOwnComments', async () => {
    const github = createFakeGitHub();
    const run = await aRunWithPullRequest(github);
    github.setStatus(run.pullRequest ?? '', {
      state: 'merged',
      comments: [
        { body: 'Say which statuses this takes.', commitId: 'c3', path: 'src/server.ts' },
        { body: 'Comment on a commit from someone else.', commitId: 'c9', path: 'README.md' },
      ],
    });
    const traces = createMemoryTraceSink();

    await record(run, github, traces);

    expect(traces.traces.map(({ run: runId, workItem, agent, step, commit, ts, outcome }) => ({ runId, workItem, agent, step, commit, ts, outcome }))).toEqual([
      { runId: run.id, workItem: 'w1', agent: 'orchestrator', step: 'outcome', commit: 'c1', ts: '2026-10-08T12:00:00.000Z', outcome: { pr: 'merged', comments: [] } },
      {
        runId: run.id,
        workItem: 'w3',
        agent: 'orchestrator',
        step: 'outcome',
        commit: 'c3',
        ts: '2026-10-08T12:00:00.000Z',
        outcome: { pr: 'changes-requested', comments: [{ path: 'src/server.ts', body: 'Say which statuses this takes.' }] },
      },
    ]);
  });

  it('recordPullRequestOutcome_closedUnmergedPullRequest_marksEveryCommitClosed', async () => {
    const github = createFakeGitHub();
    const run = await aRunWithPullRequest(github);
    github.setStatus(run.pullRequest ?? '', { state: 'closed', comments: [] });

    const written = await record(run, github);

    expect(written.map((trace) => trace.outcome?.pr)).toEqual(['closed', 'closed']);
  });

  it('recordPullRequestOutcome_openPullRequest_writesNoTrace', async () => {
    const github = createFakeGitHub();
    const traces = createMemoryTraceSink();

    const written = await record(await aRunWithPullRequest(github), github, traces);

    expect({ written, traces: traces.traces }).toEqual({ written: [], traces: [] });
  });

  it('recordPullRequestOutcome_runWithoutPullRequest_writesNoTraceAndCallsNoGitHub', async () => {
    const github = createFakeGitHub();
    const { pullRequest, ...run } = await aRunWithPullRequest(github);
    const offline = { ...github, getPullRequest: () => Promise.reject(new Error('GitHub was called')) };

    expect(pullRequest).toBeDefined();
    expect(await recordPullRequestOutcome(run, { github: offline, traces: createMemoryTraceSink(), clock, rules })).toEqual([]);
  });
});

describe('PullRequestRunSchema', () => {
  it('PullRequestRunSchema_aCodeFactoryRunWrittenAsJson_parsesKeepingEveryField', async () => {
    const run = await aRunWithPullRequest(createFakeGitHub());

    expect(PullRequestRunSchema.parse(JSON.parse(JSON.stringify(run)))).toEqual(run);
  });

  it('PullRequestRunSchema_committedOutcomeWithoutCommit_fails', async () => {
    const run = await aRunWithPullRequest(createFakeGitHub());

    expect(PullRequestRunSchema.safeParse({ ...run, outcomes: [{ workItem: 'w1', status: 'committed' }] }).success).toBe(false);
  });
});
