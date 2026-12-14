import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeGitHub } from '../../test/fake-github.js';
import { createFakeModel, unusedModel } from '../../test/fake-model.js';
import { createRepoFixture, fixtureToolLister, loadAdaptSettingsFixture, loadAgentLlmFixture, loadReportFixture, loadUsageLogFixture } from '../../test/fixtures.js';
import { createMemoryDeadLetterSink } from '../mcp/index.js';
import { findingsToSkip } from './findings-in-flight.js';
import { createGitClient } from './git-client.js';
import type { PullRequestStatus } from './github-client.js';
import { createFileMemoryStore, type MemoryAgent } from './memory-store.js';
import { recordPullRequestOutcome } from './pull-request-outcome.js';
import { reviseRun } from './revise-run.js';
import { type CodeFactoryRun, runCodeFactory } from './run-code-factory.js';
import { scoreAgents } from './scorecard.js';
import { createMemoryTraceSink } from './trace.js';

const run = promisify(execFile);
const git = async (cwd: string, ...args: string[]): Promise<string> => (await run('git', args, { cwd })).stdout.trim();

const MEMORY = resolve(import.meta.dirname, '../../memory');
const GITHUB_REPO = 'fake-org/orders-mcp';
const TIMEOUT_MS = 300_000;
const CHANGE_REQUEST = "Say which values status takes in list_orders.status's description.";

const clock = () => new Date('2026-12-08T09:00:00.000Z');
const settings = await loadAdaptSettingsFixture();
const events = await loadUsageLogFixture('healthy');
const report = await loadReportFixture('loose-schema');
const toolSchemaFinding = report.findings.find((finding) => finding.analyser === 'tool-schema') ?? expect.fail('loose-schema has no tool-schema finding');

const everyAgent = <T>(value: T): Record<MemoryAgent, T> => ({
  tester: value,
  reviewer: value,
  'tool-design': value,
  'tool-performance': value,
  'access-control': value,
  'security-hardening': value,
  'api-compatibility': value,
  'api-coverage': value,
});

const fixModel = async () =>
  createFakeModel({
    'tester-write': await loadAgentLlmFixture('tester-write'),
    'tool-design-change': await loadAgentLlmFixture('tool-design-change'),
    'reviewer-review': await loadAgentLlmFixture('reviewer-review'),
  });

const reviseModel = async () =>
  createFakeModel({
    'tester-write': await loadAgentLlmFixture('tester-write-revise-status-description'),
    'tool-design-change': await loadAgentLlmFixture('tool-design-change-revise-status-description'),
    'reviewer-review': await loadAgentLlmFixture('reviewer-review-revise-status-description'),
  });

describe('code factory phase 4', () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
  });

  // A server's repo with a remote to push to, and the GitHub and traces every run of a schedule shares.
  async function aServer() {
    const fixture = await createRepoFixture({ mcp: 'loose-schema', config: 'healthy' });
    const remote = await mkdtemp(join(tmpdir(), 'remote-'));
    cleanups.push(fixture.cleanup, () => rm(remote, { recursive: true, force: true }));
    await git(remote, 'init', '--quiet', '--bare');
    await git(fixture.path, 'remote', 'add', 'origin', remote);
    const github = createFakeGitHub();
    const traces = createMemoryTraceSink();
    const deps = (model: BaseChatModel) => ({
      models: everyAgent(model),
      prices: everyAgent({ input: 1, output: 1 }),
      run,
      git: createGitClient(run),
      github,
      memory: createFileMemoryStore(MEMORY),
      tools: fixtureToolLister,
      adapt: { settings, model: createFakeModel(), events },
      clock,
      deadLetters: createMemoryDeadLetterSink(),
      traces,
    });
    return { repo: fixture.path, github, traces, deps };
  }

  // What the factory command does before a run: ask GitHub each earlier run's PR state, then skip their findings.
  async function runAgain(earlier: readonly CodeFactoryRun[], server: Awaited<ReturnType<typeof aServer>>): Promise<CodeFactoryRun> {
    const states = new Map<string, PullRequestStatus['state']>();
    for (const { pullRequest } of earlier) if (pullRequest !== undefined) states.set(pullRequest, (await server.github.getPullRequest(pullRequest)).state);
    const skip = findingsToSkip(earlier, states, { includeRejected: false });
    return runCodeFactory({ reports: [report], repo: server.repo, githubRepo: GITHUB_REPO, skip }, server.deps(unusedModel()));
  }

  const pullRequestOf = (codeFactoryRun: CodeFactoryRun): string => codeFactoryRun.pullRequest ?? expect.fail('the run opened no pull request');

  it(
    'phase4_repeatedRunsOnOneServer_openNoDuplicateAnswerAReviewCommentAndScoreBoth',
    async () => {
      const server = await aServer();

      const first = await runCodeFactory({ reports: [report], repo: server.repo, githubRepo: GITHUB_REPO }, server.deps(await fixModel()));
      const pullRequest = pullRequestOf(first);
      expect(first.outcomes).toEqual([expect.objectContaining({ status: 'committed' })]);

      const second = await runAgain([first], server);
      expect(second.pullRequest).toBeUndefined();
      expect(second.workItems).toEqual([]);
      expect(second.skipped).toEqual([{ finding: toolSchemaFinding, reason: 'in-flight', pullRequest }]);
      expect(server.github.pullRequests).toHaveLength(1);

      const comment = server.github.addReviewComment(pullRequest, { author: 'maintainer', authorAssociation: 'MEMBER', path: 'src/server.ts', commitId: 'c0ffee0', body: CHANGE_REQUEST });
      const revision = await reviseRun({ run: first, repo: server.repo }, server.deps(await reviseModel()));
      expect(revision.outcomes).toEqual([expect.objectContaining({ comment, status: 'committed' })]);
      expect(revision.replies).toEqual([expect.objectContaining({ comment, kind: 'committed' })]);
      const again = await reviseRun({ run: first, repo: server.repo }, server.deps(unusedModel()));
      expect(again).toEqual(expect.objectContaining({ outcomes: [], replies: [], skipped: [{ comment, reason: 'answered' }] }));

      server.github.setStatus(pullRequest, { state: 'merged', comments: [] });
      const recorded = await recordPullRequestOutcome({ ...first, outcomes: [...first.outcomes, ...revision.outcomes] }, { github: server.github, traces: server.traces, clock, rules: settings.analysers['secret-exposure'] });
      expect(recorded).toHaveLength(2);
      expect(scoreAgents(server.traces.traces).filter((score) => score.agent === 'tool-design')).toEqual([
        expect.objectContaining({ workItems: 2, committed: 2, closed: 2, merged: 2, needsPerson: 0, deadLettered: 0 }),
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    'phase4_pullRequestClosedUnmerged_nextRunSkipsItsFindingAsRejected',
    async () => {
      const server = await aServer();
      const first = await runCodeFactory({ reports: [report], repo: server.repo, githubRepo: GITHUB_REPO }, server.deps(await fixModel()));
      const pullRequest = pullRequestOf(first);
      server.github.setStatus(pullRequest, { state: 'closed', comments: [] });

      const next = await runAgain([first], server);

      expect(next.skipped).toEqual([{ finding: toolSchemaFinding, reason: 'rejected', pullRequest }]);
      expect(next.pullRequest).toBeUndefined();
      expect(server.github.pullRequests).toHaveLength(1);
    },
    TIMEOUT_MS,
  );
});

