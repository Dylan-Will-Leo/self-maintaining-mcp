import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeEmbeddings } from '../../../test/fake-embeddings.js';
import { createFakeGitHub, type FakeGitHub } from '../../../test/fake-github.js';
import { createFakeModel, unusedModel } from '../../../test/fake-model.js';
import { createMemoryRepoFixture, createRepoFixture, createServerFolderFixture, loadAgentLlmFixture, type RepoFixture } from '../../../test/fixtures.js';
import { lessonsFile, recurringComment, recurringReviewIds, traceId, tracesOf } from '../../../test/trace-fixtures.js';
import type { FixtureCheck, Trace } from '../../code-factory/index.js';
import { learn, type LearnDeps } from './learn.js';
import { NO_TERMINAL } from '../../../test/terminal.js';

const run = promisify(execFile);
const git = async (cwd: string, ...args: string[]): Promise<string> => (await run('git', args, { cwd })).stdout.trim();

const GITHUB_REPO = 'fake-org/self-maintaining-mcp';
const BRANCH = 'learning-loop/tool-design-2026-11-13';
const ENV = {
  OPENROUTER_API_KEY: 'fake-openrouter-key',
  ADAPT_MODEL_ANALYSER: 'fake/analyser',
  ADAPT_MODEL_CODER: 'fake/coder',
  ADAPT_MODEL_TESTER: 'fake/tester',
  ADAPT_MODEL_REVIEWER: 'fake/reviewer',
  ADAPT_MODEL_LEARNER: 'fake/learner',
  ADAPT_MODEL_PRICES: JSON.stringify({ 'fake/coder': { input: 1, output: 1 }, 'fake/tester': { input: 1, output: 1 }, 'fake/reviewer': { input: 1, output: 1 } }),
  GITHUB_TOKEN: 'fake-github-token',
};

const passingCheck: FixtureCheck = () => Promise.resolve([{ fixture: 'loose-schema', passed: true, reviewRounds: 1 }]);

describe('learn', () => {
  const cleanups: (() => Promise<void>)[] = [];
  let stdout: string[];
  let stderr: string[];
  let checks: string[];

  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
  });

  const track = (fixture: RepoFixture): string => {
    cleanups.push(fixture.cleanup);
    return fixture.path;
  };

  async function aMemoryRepo(): Promise<string> {
    const repo = track(await createMemoryRepoFixture({ 'agents/tool-design/lessons.md': lessonsFile(2, []), 'agents/reviewer/lessons.md': lessonsFile(2, []) }));
    const remote = await mkdtemp(join(tmpdir(), 'remote-'));
    cleanups.push(() => rm(remote, { recursive: true, force: true }));
    await git(remote, 'init', '--quiet', '--bare');
    await git(repo, 'remote', 'add', 'origin', remote);
    return repo;
  }

  async function aServerWithTraces(traces: readonly Trace[]): Promise<string> {
    const repo = track(await createRepoFixture({ mcp: 'healthy', config: 'healthy' }));
    const dir = track(await createServerFolderFixture('orders', repo));
    await writeFile(join(dir, 'traces.jsonl'), traces.map((trace) => `${JSON.stringify(trace)}\n`).join(''));
    return dir;
  }

  // A server folder whose checkout holds one commit people merged with no comments, and the traces of the work item behind it.
  async function aServerWithACleanMerge(): Promise<string> {
    const repo = track(await createRepoFixture({ mcp: 'healthy', config: 'healthy' }));
    await writeFile(join(repo, 'notes.md'), 'Describe the status values.\n');
    await git(repo, 'add', '--all');
    await git(repo, 'commit', '--quiet', '--message', 'fix(list_orders): tool-schema');
    const commit = await git(repo, 'rev-parse', 'HEAD');
    const dir = track(await createServerFolderFixture('orders', repo));
    const traces = tracesOf({ run: 'run-m', lessons: 2, outcome: 'merged', commit, server: 'orders' });
    await writeFile(join(dir, 'traces.jsonl'), traces.map((trace) => `${JSON.stringify(trace)}\n`).join(''));
    return dir;
  }

  function deps(learner: BaseChatModel, github: FakeGitHub, env: Readonly<Record<string, string>> = ENV): LearnDeps {
    stdout = [];
    stderr = [];
    checks = [];
    return {
      ...NO_TERMINAL,
      clock: () => new Date('2026-11-13T09:00:00.000Z'),
      env,
      readFile: (path) => readFile(path, 'utf8'),
      writeFile: (path, text) => writeFile(path, text, 'utf8'),
      stdout: (line) => stdout.push(line),
      stderr: (line) => stderr.push(line),
      run,
      fetch: () => Promise.reject(new Error('no network in tests')),
      sleep: () => Promise.resolve(),
      createModel: (_config, role) => (role === 'learner' ? learner : unusedModel()),
      createEmbeddings: () => createFakeEmbeddings(),
      createGitHubClient: () => github,
      createFixtureCheck: (agent) => {
        checks.push(agent);
        return passingCheck;
      },
    };
  }

  const args = (repo: string, ...servers: string[]) => ['--agent', 'tool-design', '--repo', repo, '--github-repo', GITHUB_REPO, ...servers.flatMap((dir) => ['--server', dir])];

  it('learn_recurringReviewComment_opensOneDraftLessonPullRequest', async () => {
    const repo = await aMemoryRepo();
    const server = await aServerWithTraces(recurringComment);
    const github = createFakeGitHub();
    const learner = createFakeModel({ 'learner-propose': await loadAgentLlmFixture('learner-propose') });

    const exitCode = await learn(args(repo, server), deps(learner, github));

    expect(stderr).toEqual([]);
    expect(exitCode).toBe(0);
    expect(github.pullRequests).toEqual([expect.objectContaining({ repo: GITHUB_REPO, base: 'main', branch: BRANCH })]);
    expect(checks).toEqual(['tool-design']);
    expect(JSON.parse(stdout.join('\n'))).toEqual({
      agent: 'tool-design',
      patterns: 1,
      kept: [expect.objectContaining({ kind: 'add-lesson', sources: recurringReviewIds })],
      dropped: [],
      pullRequest: github.pullRequests[0]?.url,
    });
  });

  it('learn_tracesSplitOverTwoServers_areReadTogether', async () => {
    const repo = await aMemoryRepo();
    const half = recurringComment.length / 2;
    const servers = [await aServerWithTraces(recurringComment.slice(0, half)), await aServerWithTraces(recurringComment.slice(half))];
    const github = createFakeGitHub();
    const learner = createFakeModel({ 'learner-propose': await loadAgentLlmFixture('learner-propose') });

    const exitCode = await learn(args(repo, ...servers), deps(learner, github));

    expect(exitCode).toBe(0);
    expect(github.pullRequests).toHaveLength(1);
  });

  it('learn_cleanMergedWorkItem_proposesItsWorkedExample', async () => {
    const repo = await aMemoryRepo();
    const server = await aServerWithACleanMerge();
    const github = createFakeGitHub();

    const exitCode = await learn(args(repo, server), deps(createFakeModel(), github));

    expect(stderr).toEqual([]);
    expect(exitCode).toBe(0);
    expect(JSON.parse(stdout.join('\n'))).toEqual(
      expect.objectContaining({
        kept: [expect.objectContaining({ kind: 'add-example', analyser: 'tool-schema', workItem: traceId('run-m', 'work-item'), body: expect.stringContaining('+Describe the status values.') })],
        dropped: [],
        pullRequest: github.pullRequests[0]?.url,
      }),
    );
  });

  it('learn_reviewer_proposesNoWorkedExample', async () => {
    const repo = await aMemoryRepo();
    const server = await aServerWithACleanMerge();
    const github = createFakeGitHub();

    const exitCode = await learn(['--agent', 'reviewer', '--repo', repo, '--github-repo', GITHUB_REPO, '--server', server], deps(createFakeModel(), github));

    expect(exitCode).toBe(0);
    expect(JSON.parse(stdout.join('\n'))).toEqual(expect.objectContaining({ kept: [], dropped: [] }));
    expect(github.pullRequests).toEqual([]);
  });

  it('learn_noPatterns_makesNoModelCallAndOpensNoPullRequest', async () => {
    const repo = await aMemoryRepo();
    const server = await aServerWithTraces([]);
    const github = createFakeGitHub();
    const learner = createFakeModel();

    const exitCode = await learn(args(repo, server), deps(learner, github));

    expect(exitCode).toBe(0);
    expect(learner.calls).toEqual([]);
    expect(github.pullRequests).toEqual([]);
    expect(JSON.parse(stdout.join('\n'))).toEqual({ agent: 'tool-design', patterns: 0, kept: [], dropped: [] });
  });

  it('learn_unknownAgent_exits2WithUsage', async () => {
    const repo = await aMemoryRepo();

    const exitCode = await learn(['--agent', 'orchestrator', '--repo', repo, '--github-repo', GITHUB_REPO], deps(unusedModel(), createFakeGitHub()));

    expect(exitCode).toBe(2);
    expect(stderr.join('\n')).toContain('Usage: self-maintaining-mcp learn');
    expect(stderr.join('\n')).toContain('tool-design');
  });

  it('learn_noGitHubToken_exits1NamingIt', async () => {
    const repo = await aMemoryRepo();

    const exitCode = await learn(args(repo), deps(unusedModel(), createFakeGitHub(), { ...ENV, GITHUB_TOKEN: '' }));

    expect(exitCode).toBe(1);
    expect(stderr.join('\n')).toContain('GITHUB_TOKEN');
  });
});
