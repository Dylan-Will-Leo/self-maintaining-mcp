import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEmbeddings } from '../../../test/fake-embeddings.js';
import { createFakeGitHub, type FakeGitHub } from '../../../test/fake-github.js';
import { createFakeModel, unusedModel } from '../../../test/fake-model.js';
import { createRepoFixture, createServerFolderFixture, fixtureToolLister, loadAgentLlmFixture, reportFixturePath } from '../../../test/fixtures.js';
import { replyMarker } from '../../code-factory/index.js';
import { globFiles } from '../source-files.js';
import { factory } from './factory.js';
import { revise, type ReviseDeps } from './revise.js';
import { NO_TERMINAL } from '../../../test/terminal.js';

const run = promisify(execFile);
const git = async (cwd: string, ...args: string[]): Promise<string> => (await run('git', args, { cwd })).stdout.trim();

const MEMORY = resolve(import.meta.dirname, '../../../memory');
const TIMEOUT_MS = 180_000;
const MODEL_ENV = {
  OPENROUTER_API_KEY: 'fake-openrouter-key',
  ADAPT_MODEL_ANALYSER: 'fake/analyser',
  ADAPT_MODEL_CODER: 'fake/coder',
  ADAPT_MODEL_TESTER: 'fake/tester',
  ADAPT_MODEL_REVIEWER: 'fake/reviewer',
  ADAPT_MODEL_PRICES: JSON.stringify({ 'fake/coder': { input: 1, output: 1 }, 'fake/tester': { input: 1, output: 1 }, 'fake/reviewer': { input: 1, output: 1 } }),
};
const WITH_TOKEN = { ...MODEL_ENV, GITHUB_TOKEN: 'fake-github-token' };

type Recorded = { readonly stdout: string[]; readonly stderr: string[] };

function depsFor(env: Readonly<Record<string, string>>, model: BaseChatModel, github: FakeGitHub): { deps: ReviseDeps; recorded: Recorded } {
  const recorded: Recorded = { stdout: [], stderr: [] };
  const deps: ReviseDeps = {
    ...NO_TERMINAL,
    clock: () => new Date('2026-10-01T09:30:00.000Z'),
    env,
    readFile: (path) => readFile(path, 'utf8'),
    writeFile: async (path, text) => {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, text, 'utf8');
    },
    stdout: (line) => recorded.stdout.push(line),
    stderr: (line) => recorded.stderr.push(line),
    run,
    fetch: () => Promise.reject(new Error('no network in tests')),
    sleep: () => Promise.resolve(),
    glob: globFiles,
    memoryDir: MEMORY,
    createToolLister: () => fixtureToolLister,
    createModel: (_config, role) => (role === 'analyser' ? createFakeModel() : model),
    createEmbeddings: () => createFakeEmbeddings(),
    createGitHubClient: () => github,
  };
  return { deps, recorded };
}

describe('revise', () => {
  let repo: string;
  let dir: string;
  let github: FakeGitHub;
  let runFile: string;
  let pullRequest: string;
  const cleanups: (() => Promise<void>)[] = [];

  beforeAll(async () => {
    const fixture = await createRepoFixture({ mcp: 'loose-schema', config: 'healthy' });
    const remote = await mkdtemp(join(tmpdir(), 'remote-'));
    cleanups.push(fixture.cleanup, () => rm(remote, { recursive: true, force: true }));
    repo = fixture.path;
    await git(remote, 'init', '--quiet', '--bare');
    await git(repo, 'remote', 'add', 'origin', remote);
    const server = await createServerFolderFixture('loose-schema', repo);
    cleanups.push(server.cleanup);
    dir = server.path;
    github = createFakeGitHub();
    const model = createFakeModel({
      'tester-write': await loadAgentLlmFixture('tester-write'),
      'tool-design-change': await loadAgentLlmFixture('tool-design-change'),
      'reviewer-review': await loadAgentLlmFixture('reviewer-review'),
    });
    const { deps, recorded } = depsFor(WITH_TOKEN, model, github);
    await factory(['--server', dir, '--report', reportFixturePath('loose-schema')], deps);
    const summary = JSON.parse(recorded.stdout.join('\n')) as { run: string; pullRequest: string };
    runFile = summary.run;
    pullRequest = summary.pullRequest;
  }, TIMEOUT_MS);

  afterAll(async () => {
    await Promise.all(cleanups.map((cleanup) => cleanup()));
  });

  it('revise_noGitHubToken_exits1NamingIt', async () => {
    const { deps, recorded } = depsFor(MODEL_ENV, unusedModel(), github);

    const exitCode = await revise(['--server', dir, '--run', runFile], deps);

    expect(exitCode).toBe(1);
    expect(recorded.stderr.join('\n')).toContain('GITHUB_TOKEN');
  });

  it('revise_missingRunFile_exits1NamingIt', async () => {
    const missing = join(dir, 'runs', '0000000000000000.json');
    const { deps, recorded } = depsFor(WITH_TOKEN, unusedModel(), github);

    const exitCode = await revise(['--server', dir, '--run', missing], deps);

    expect(exitCode).toBe(1);
    expect(recorded.stderr.join('\n')).toContain(missing);
  });

  it('revise_unknownFlag_exits2WithUsage', async () => {
    const { deps, recorded } = depsFor(WITH_TOKEN, unusedModel(), github);

    const exitCode = await revise(['--server', dir, '--run', runFile, '--dry-run'], deps);

    expect(exitCode).toBe(2);
    expect(recorded.stderr.join('\n')).toContain('Usage: self-maintaining-mcp revise');
  });

  it(
    'revise_oneMaintainerComment_writesTheFirstRevisionFileAndPrintsItsSummary',
    async () => {
      const comment = github.addReviewComment(pullRequest, { author: 'maintainer', authorAssociation: 'OWNER', path: 'src/server.ts', commitId: 'c0ffee0', body: "Say which values status takes in list_orders.status's description." });
      const model = createFakeModel({
        'tester-write': await loadAgentLlmFixture('tester-write-revise-status-description'),
        'tool-design-change': await loadAgentLlmFixture('tool-design-change-revise-status-description'),
        'reviewer-review': await loadAgentLlmFixture('reviewer-review-revise-status-description'),
      });
      const { deps, recorded } = depsFor(WITH_TOKEN, model, github);

      const exitCode = await revise(['--server', dir, '--run', runFile], deps);

      expect(recorded.stderr).toEqual([]);
      expect(exitCode).toBe(0);
      const revisionFile = runFile.replace(/\.json$/, '-revision-1.json');
      const summary = JSON.parse(recorded.stdout.join('\n')) as Record<string, unknown>;
      expect(summary).toEqual({
        revision: revisionFile,
        run: expect.stringMatching(/^[0-9a-f]{16}$/),
        pullRequest,
        outcomes: [{ comment, workItem: expect.any(String), status: 'committed', commit: expect.any(String) }],
        replies: [{ comment, kind: 'committed' }],
        skipped: [],
        cost: expect.objectContaining({ totalUsd: expect.any(Number) }),
      });
      const written = JSON.parse(await readFile(revisionFile, 'utf8')) as { replies: { body: string }[] };
      expect(written.replies[0]?.body).toContain(replyMarker(comment));
    },
    TIMEOUT_MS,
  );
});
