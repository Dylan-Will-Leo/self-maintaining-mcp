import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeEmbeddings } from '../../../test/fake-embeddings.js';
import { createFakeGitHub, type FakeGitHub } from '../../../test/fake-github.js';
import { createRepoFixture, createServerFolderFixture, type RepoFixture } from '../../../test/fixtures.js';
import { parseTraceLog } from '../../code-factory/index.js';
import { globFiles } from '../source-files.js';
import { prOutcome, type PrOutcomeDeps } from './pr-outcome.js';
import { NO_TERMINAL } from '../../../test/terminal.js';

const ENV = { OPENROUTER_API_KEY: 'fake-openrouter-key', ADAPT_MODEL_ANALYSER: 'fake/analyser', GITHUB_TOKEN: 'fake-github-token' };

const committed = (workItem: string, commit: string) => ({
  workItem,
  status: 'committed',
  commit,
  reviewRounds: 1,
  checks: [],
  rerun: { analysers: ['tool-schema'], remaining: [], toConfirm: [] },
  comments: [],
  handoffs: [],
});

describe('prOutcome', () => {
  const cleanups: RepoFixture[] = [];
  let dir: string;
  let github: FakeGitHub;
  let pullRequest: string;
  let runFile: string;
  let stdout: string[];
  let stderr: string[];

  beforeEach(async () => {
    const repo = await createRepoFixture({ mcp: 'healthy', config: 'healthy' });
    cleanups.push(repo);
    const server = await createServerFolderFixture('orders', repo.path);
    cleanups.push(server);
    dir = server.path;
    github = createFakeGitHub();
    pullRequest = await github.openPullRequest({ repo: 'acme/orders-mcp', base: 'main', branch: 'code-factory/orders-2026-10-01', title: 't', body: '' });
    runFile = join(dir, 'runs', 'a1b2c3d4e5f60718.json');
    await mkdir(dirname(runFile), { recursive: true });
    const outcomes = [committed('w1', 'c1'), { workItem: 'w2', status: 'needs-person', reason: 'a person must decide' }, committed('w3', 'c3')];
    await writeFile(runFile, JSON.stringify({ id: 'a1b2c3d4e5f60718', server: 'orders', branch: 'code-factory/orders-2026-10-01', outcomes, pullRequest }));
  });

  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((fixture) => fixture.cleanup()));
  });

  function deps(env: Readonly<Record<string, string>> = ENV): PrOutcomeDeps {
    stdout = [];
    stderr = [];
    return {
      ...NO_TERMINAL,
      clock: () => new Date('2026-10-08T12:00:00.000Z'),
      env,
      readFile: (path) => readFile(path, 'utf8'),
      writeFile: (path, text) => writeFile(path, text, 'utf8'),
      stdout: (line) => stdout.push(line),
      stderr: (line) => stderr.push(line),
      fetch: () => Promise.reject(new Error('no network in tests')),
      sleep: () => Promise.resolve(),
      createEmbeddings: () => createFakeEmbeddings(),
      createGitHubClient: () => github,
      glob: globFiles,
    };
  }

  const traces = async () => parseTraceLog(await readFile(join(dir, 'traces.jsonl'), 'utf8').catch(() => ''));

  it('prOutcome_runWithARevision_recordsTheRevisionsCommitsToo', async () => {
    const revision = { run: 'a1b2c3d4e5f60718', outcomes: [{ ...committed('w1-revision', 'c4'), comment: 7 }, { workItem: 'w3-revision', status: 'needs-person', reason: 'a question', comment: 8 }], replies: [], skipped: [], cost: {} };
    await writeFile(join(dir, 'runs', 'a1b2c3d4e5f60718-revision-1.json'), JSON.stringify(revision));
    github.setStatus(pullRequest, { state: 'merged', comments: [] });

    const exitCode = await prOutcome(['--server', dir, '--run', runFile], deps());

    expect(exitCode).toBe(0);
    expect((await traces()).map((trace) => [trace.workItem, trace.commit, trace.outcome?.pr])).toEqual([
      ['w1', 'c1', 'merged'],
      ['w3', 'c3', 'merged'],
      ['w1-revision', 'c4', 'merged'],
    ]);
    expect(JSON.parse(stdout.join('\n'))).toEqual(expect.objectContaining({ recorded: 3, revisions: 1 }));
  });

  it('prOutcome_mergedPullRequest_writesOneOutcomeTracePerCommittedWorkItem', async () => {
    github.setStatus(pullRequest, { state: 'merged', comments: [] });

    const exitCode = await prOutcome(['--server', dir, '--run', runFile], deps());

    expect(stderr).toEqual([]);
    expect(exitCode).toBe(0);
    const written = await traces();
    expect(written.map((trace) => [trace.workItem, trace.step, trace.outcome?.pr])).toEqual([
      ['w1', 'outcome', 'merged'],
      ['w3', 'outcome', 'merged'],
    ]);
    expect(JSON.parse(stdout.join('\n'))).toEqual({ run: 'a1b2c3d4e5f60718', pullRequest, recorded: 2, revisions: 0 });
  });

  it('prOutcome_openPullRequest_writesNothingAndExits0', async () => {
    const exitCode = await prOutcome(['--server', dir, '--run', runFile], deps());

    expect(exitCode).toBe(0);
    expect(await traces()).toEqual([]);
    expect(JSON.parse(stdout.join('\n'))).toEqual({ run: 'a1b2c3d4e5f60718', pullRequest, recorded: 0, revisions: 0 });
  });

  it('prOutcome_runWithoutPullRequest_writesNothing', async () => {
    await writeFile(runFile, JSON.stringify({ id: 'a1b2c3d4e5f60718', outcomes: [] }));

    const exitCode = await prOutcome(['--server', dir, '--run', runFile], deps());

    expect(exitCode).toBe(0);
    expect(JSON.parse(stdout.join('\n'))).toEqual({ run: 'a1b2c3d4e5f60718', recorded: 0, revisions: 0 });
  });

  it('prOutcome_invalidRunFile_exits1NamingIt', async () => {
    await writeFile(runFile, JSON.stringify({ id: 'a1b2c3d4e5f60718', outcomes: [{ workItem: 'w1', status: 'committed' }] }));

    const exitCode = await prOutcome(['--server', dir, '--run', runFile], deps());

    expect(exitCode).toBe(1);
    expect(stderr.join('\n')).toContain(runFile);
  });

  it('prOutcome_noGitHubToken_exits1NamingIt', async () => {
    const exitCode = await prOutcome(['--server', dir, '--run', runFile], deps({ ...ENV, GITHUB_TOKEN: '' }));

    expect(exitCode).toBe(1);
    expect(stderr.join('\n')).toContain('GITHUB_TOKEN');
  });
});
