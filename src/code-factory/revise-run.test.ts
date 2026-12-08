import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFakeGitHub, type FakeGitHub } from '../../test/fake-github.js';
import { createFakeModel, unusedModel } from '../../test/fake-model.js';
import { createRepoFixture, fixtureToolLister, loadAdaptSettingsFixture, loadAgentLlmFixture, loadReportFixture, loadUsageLogFixture } from '../../test/fixtures.js';
import { createMemoryDeadLetterSink } from '../mcp/index.js';
import { createGitClient } from './git-client.js';
import { InvalidReport } from './intake.js';
import { createFileMemoryStore, type MemoryAgent } from './memory-store.js';
import { replyMarker, reviseRun } from './revise-run.js';
import { type CodeFactoryRun, type RunCodeFactoryDeps, runCodeFactory } from './run-code-factory.js';
import { createMemoryTraceSink, type MemoryTraceSink } from './trace.js';

const run = promisify(execFile);
const git = async (cwd: string, ...args: string[]): Promise<string> => (await run('git', args, { cwd })).stdout.trim();

const MEMORY = resolve(import.meta.dirname, '../../memory');
const GITHUB_REPO = 'fake-org/orders-mcp';
const TIMEOUT_MS = 180_000;
const CHANGE_REQUEST = "Say which values status takes in list_orders.status's description.";

const clock = () => new Date('2026-10-01T09:30:00.000Z');
const settings = await loadAdaptSettingsFixture();
const events = await loadUsageLogFixture('healthy');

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

const depsWith = (model: BaseChatModel, github: FakeGitHub, traces: MemoryTraceSink = createMemoryTraceSink()): RunCodeFactoryDeps => ({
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

const reviseModel = async (overrides: Readonly<Record<string, unknown>> = {}) =>
  createFakeModel({
    'tester-write': await loadAgentLlmFixture('tester-write-revise-status-description'),
    'tool-design-change': await loadAgentLlmFixture('tool-design-change-revise-status-description'),
    'reviewer-review': await loadAgentLlmFixture('reviewer-review-revise-status-description'),
    ...overrides,
  });

const aComment = (body: string, overrides: { readonly path?: string; readonly authorAssociation?: string } = {}) => ({
  author: 'maintainer',
  authorAssociation: overrides.authorAssociation ?? 'MEMBER',
  path: overrides.path ?? 'src/server.ts',
  commitId: 'c0ffee0',
  body,
});

describe('reviseRun', () => {
  describe('on a run with an open pull request', () => {
    let repo: string;
    let remote: string;
    let github: FakeGitHub;
    let codeFactoryRun: CodeFactoryRun;
    let pullRequest: string;
    const cleanups: (() => Promise<void>)[] = [];

    beforeAll(async () => {
      const fixture = await createRepoFixture({ mcp: 'loose-schema', config: 'healthy' });
      remote = await mkdtemp(join(tmpdir(), 'remote-'));
      cleanups.push(fixture.cleanup, () => rm(remote, { recursive: true, force: true }));
      repo = fixture.path;
      await git(remote, 'init', '--quiet', '--bare');
      await git(repo, 'remote', 'add', 'origin', remote);
      github = createFakeGitHub();
      const model = createFakeModel({
        'tester-write': await loadAgentLlmFixture('tester-write'),
        'tool-design-change': await loadAgentLlmFixture('tool-design-change'),
        'reviewer-review': await loadAgentLlmFixture('reviewer-review'),
      });
      codeFactoryRun = await runCodeFactory({ reports: [await loadReportFixture('loose-schema')], repo, githubRepo: GITHUB_REPO }, depsWith(model, github));
      pullRequest = codeFactoryRun.pullRequest ?? expect.fail('the run opened no pull request');
    }, TIMEOUT_MS);

    afterAll(async () => {
      await Promise.all(cleanups.map((cleanup) => cleanup()));
    });

    const remoteHead = () => git(remote, 'rev-parse', codeFactoryRun.branch);

    const revise = (model: BaseChatModel, traces?: MemoryTraceSink) => reviseRun({ run: codeFactoryRun, repo }, depsWith(model, github, traces));

    it(
      'reviseRun_commentOnAFileNoCommitChanged_repliesItIsLeftForAPersonWithoutACommit',
      async () => {
        const head = await remoteHead();
        const comment = github.addReviewComment(pullRequest, aComment('Mention list_orders here too.', { path: 'README.md' }));

        const revision = await revise(unusedModel());

        expect(revision.replies).toEqual([{ comment, kind: 'for-a-person', body: expect.stringContaining('No commit in this pull request changed `README.md`') }]);
        expect(revision.outcomes).toEqual([]);
        expect(await remoteHead()).toBe(head);
      },
      TIMEOUT_MS,
    );

    it(
      'reviseRun_commentTheReviewerJudgesAQuestion_repliesItIsLeftForAPersonWithoutACommit',
      async () => {
        const head = await remoteHead();
        const comment = github.addReviewComment(pullRequest, aComment('Why is list_orders read-only?'));

        const revision = await revise(await reviseModel({ 'reviewer-review': await loadAgentLlmFixture('reviewer-review-revise-question') }));

        expect(revision.outcomes).toEqual([expect.objectContaining({ comment, status: 'needs-person' })]);
        expect(revision.replies).toEqual([{ comment, kind: 'for-a-person', body: expect.stringMatching(/^Left for a person: the reviewer judges the review comment a question/) }]);
        expect(await remoteHead()).toBe(head);
      },
      TIMEOUT_MS,
    );

    it(
      'reviseRun_revisionThatFailsItsChecks_isDeadLetteredWithAReplyGivingTheReasonAndPushesNothing',
      async () => {
        const head = await remoteHead();
        const comment = github.addReviewComment(pullRequest, aComment(CHANGE_REQUEST));

        const revision = await revise(await reviseModel({ 'tool-design-change': await loadAgentLlmFixture('tool-design-change') }));

        expect(revision.outcomes).toEqual([expect.objectContaining({ comment, status: 'dead-lettered', agent: 'tool-design', step: 'change' })]);
        expect(revision.replies).toEqual([{ comment, kind: 'dead-lettered', body: expect.stringContaining("The code factory couldn't make this change:") }]);
        expect(await remoteHead()).toBe(head);
      },
      TIMEOUT_MS,
    );

    it(
      'reviseRun_maintainersChangeRequestOnACommittedFile_pushesOneCommitAndRepliesNamingIt',
      async () => {
        const head = await remoteHead();
        const comment = github.addReviewComment(pullRequest, aComment(CHANGE_REQUEST, { authorAssociation: 'OWNER' }));
        const traces = createMemoryTraceSink();

        const revision = await revise(await reviseModel(), traces);

        const [outcome] = revision.outcomes;
        const commit = outcome?.status === 'committed' ? outcome.commit : expect.fail('the revision committed nothing');
        expect(await git(remote, 'rev-list', `${head}..${codeFactoryRun.branch}`)).toBe(commit);
        expect(await git(remote, 'show', '--format=%s', '--no-patch', commit)).toBe(`fix(list_orders): answer review comment ${comment}`);
        expect(revision.replies).toEqual([{ comment, kind: 'committed', body: `Done in ${commit.slice(0, 7)}. Names list_orders.status's values in its description, as the review comment asks.\n\n${replyMarker(comment)}` }]);
        expect(revision.replies[0]?.body).not.toContain(CHANGE_REQUEST);
        expect(new Set(traces.traces.map((trace) => trace.revisionOf))).toEqual(new Set([comment]));
        expect(traces.traces.every((trace) => trace.run === codeFactoryRun.id)).toBe(true);
      },
      TIMEOUT_MS,
    );

    it('reviseRun_everyCommentAlreadyAnswered_skipsThemAsAnsweredWithoutAModelCall', async () => {
      const head = await remoteHead();
      const before = github.reviewComments(pullRequest).length;

      const revision = await revise(unusedModel());

      expect(revision.skipped).toHaveLength(4);
      expect(revision.skipped.every((skipped) => skipped.reason === 'answered')).toBe(true);
      expect(github.reviewComments(pullRequest)).toHaveLength(before);
      expect(await remoteHead()).toBe(head);
    });
  });

  describe('without opening a worktree', () => {
    const aRunWith = async (github: FakeGitHub): Promise<CodeFactoryRun> => ({
      id: 'a1b2c3d4e5f60718',
      server: 'orders',
      branch: 'code-factory/orders-2026-10-01',
      workItems: [],
      outcomes: [],
      needsPerson: [],
      skipped: [],
      deadLetters: [],
      cost: { totalUsd: 0, inputTokens: 0, outputTokens: 0, byAgent: {}, byWorkItem: {} },
      pullRequest: await github.openPullRequest({ repo: GITHUB_REPO, base: 'main', branch: 'code-factory/orders-2026-10-01', title: 'code-factory: 1 fix for orders', body: '' }),
    });

    it.each(['CONTRIBUTOR', 'NONE'])('reviseRun_commentByA %s_isSkippedAsNotAMaintainer', async (authorAssociation) => {
      const github = createFakeGitHub();
      const codeFactoryRun = await aRunWith(github);
      const comment = github.addReviewComment(codeFactoryRun.pullRequest ?? '', aComment(CHANGE_REQUEST, { authorAssociation }));

      const revision = await reviseRun({ run: codeFactoryRun, repo: '/no/checkout/needed' }, depsWith(unusedModel(), github));

      expect(revision).toEqual(expect.objectContaining({ outcomes: [], replies: [], skipped: [{ comment, reason: 'not-a-maintainer' }] }));
    });

    it.each(['closed', 'merged'] as const)('reviseRun_%sPullRequest_throwsInvalidReportNamingItsState', async (state) => {
      const github = createFakeGitHub();
      const codeFactoryRun = await aRunWith(github);
      github.setStatus(codeFactoryRun.pullRequest ?? '', { state, comments: [] });

      const revising = reviseRun({ run: codeFactoryRun, repo: '/no/checkout/needed' }, depsWith(unusedModel(), github));

      await expect(revising).rejects.toThrow(InvalidReport);
      await expect(reviseRun({ run: codeFactoryRun, repo: '/no/checkout/needed' }, depsWith(unusedModel(), github))).rejects.toThrow(`is ${state}, not open`);
    });
  });
});
