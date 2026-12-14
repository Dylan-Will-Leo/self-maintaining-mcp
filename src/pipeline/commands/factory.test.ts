import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEmbeddings } from '../../../test/fake-embeddings.js';
import { createFakeGitHub, type FakeGitHub } from '../../../test/fake-github.js';
import { createFakeModel, type FakeModel, unusedModel } from '../../../test/fake-model.js';
import { createRepoFixture, createServerFolderFixture, fixtureToolLister, loadAgentLlmFixture, reportFixturePath } from '../../../test/fixtures.js';
import type { CodeFactoryRun } from '../../code-factory/index.js';
import { globFiles } from '../source-files.js';
import { factory, type FactoryDeps } from './factory.js';
import { A_TERMINAL, INTERACTIVE, NO_TERMINAL, type TerminalSettings } from '../../../test/terminal.js';

const run = promisify(execFile);
const git = async (cwd: string, ...args: string[]): Promise<string> => (await run('git', args, { cwd })).stdout.trim();

const MEMORY = resolve(import.meta.dirname, '../../../memory');
const BRANCH = 'code-factory/orders-2026-10-01';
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

type Summary = {
  readonly run: string;
  readonly branch: string;
  readonly pullRequest?: string;
  readonly outcomes: readonly { readonly workItem: string; readonly status: string }[];
  readonly skipped: readonly { readonly finding: string; readonly reason: string; readonly pullRequest: string }[];
  readonly skippedNotChecked?: string;
};

type Setup = { readonly repo: string; readonly remote: string; readonly dir: string; readonly cleanup: () => Promise<void> };

async function setUp(): Promise<Setup> {
  const repo = await createRepoFixture({ mcp: 'loose-schema', config: 'healthy' });
  const remote = await mkdtemp(join(tmpdir(), 'remote-'));
  await git(remote, 'init', '--quiet', '--bare');
  await git(repo.path, 'remote', 'add', 'origin', remote);
  const server = await createServerFolderFixture('loose-schema', repo.path);
  const cleanup = async () => {
    await Promise.all([repo.cleanup(), server.cleanup(), rm(remote, { recursive: true, force: true })]);
  };
  return { repo: repo.path, remote, dir: server.path, cleanup };
}

const agentModel = async (): Promise<FakeModel> =>
  createFakeModel({
    'tester-write': await loadAgentLlmFixture('tester-write'),
    'tool-design-change': await loadAgentLlmFixture('tool-design-change'),
    'reviewer-review': await loadAgentLlmFixture('reviewer-review'),
  });

type Recorded = { readonly stdout: string[]; readonly stderr: string[]; readonly tokens: string[] };

type DepsOptions = { readonly terminal?: TerminalSettings; readonly now?: string };

function depsFor(env: Readonly<Record<string, string>>, model: BaseChatModel, github: FakeGitHub, { terminal = NO_TERMINAL, now = '2026-10-01T09:30:00.000Z' }: DepsOptions = {}): { deps: FactoryDeps; recorded: Recorded } {
  const recorded: Recorded = { stdout: [], stderr: [], tokens: [] };
  const deps: FactoryDeps = {
    ...terminal,
    clock: () => new Date(now),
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
    createGitHubClient: ({ token }) => {
      recorded.tokens.push(token);
      return github;
    },
  };
  return { deps, recorded };
}

const summaryOf = (recorded: Recorded): Summary => JSON.parse(recorded.stdout.join('\n')) as Summary;
const REPORT = ['--report', reportFixturePath('loose-schema')];

describe('factory', () => {
  describe('dryRun', () => {
    let setup: Setup;
    let github: FakeGitHub;
    let recorded: Recorded;
    let exitCode: number;

    beforeAll(async () => {
      setup = await setUp();
      github = createFakeGitHub();
      const built = depsFor(MODEL_ENV, await agentModel(), github);
      recorded = built.recorded;
      exitCode = await factory(['--server', setup.dir, ...REPORT, '--dry-run'], built.deps);
    }, TIMEOUT_MS);

    afterAll(async () => {
      await setup.cleanup();
    });

    it('factory_dryRun_commitsOneWorkItemOnACodeFactoryBranch', async () => {
      expect(recorded.stderr).toEqual([]);
      expect(exitCode).toBe(0);
      expect(summaryOf(recorded).branch).toBe(BRANCH);
      expect(summaryOf(recorded).outcomes.map((outcome) => outcome.status)).toEqual(['committed']);
      expect((await git(setup.repo, 'log', '--format=%H', `main..${BRANCH}`)).split('\n')).toHaveLength(1);
    });

    it('factory_dryRun_pushesNothingAndOpensNoPullRequest', async () => {
      expect(await git(setup.remote, 'branch', '--list')).toBe('');
      expect(github.pullRequests).toEqual([]);
      expect(recorded.tokens).toEqual([]);
      expect(summaryOf(recorded).pullRequest).toBe(`dry-run:${BRANCH}`);
    });

    it('factory_dryRun_skipsNothingAndSaysWhy', () => {
      expect(summaryOf(recorded).skipped).toEqual([]);
      expect(summaryOf(recorded).skippedNotChecked).toMatch(/dry run reads no GitHub token/);
    });

    it('factory_dryRun_writesTheRunToRuns', async () => {
      const written = JSON.parse(await readFile(summaryOf(recorded).run, 'utf8')) as CodeFactoryRun;

      expect(dirname(summaryOf(recorded).run)).toBe(join(setup.dir, 'runs'));
      expect(summaryOf(recorded).run).toBe(join(setup.dir, 'runs', `${written.id}.json`));
      expect(written.outcomes.map((outcome) => outcome.status)).toEqual(['committed']);
    });

    it('factory_dryRunWithoutATerminal_printsNothingToStderrAndOneJsonLineToStdout', () => {
      expect(recorded.stderr).toEqual([]);
      expect(recorded.stdout).toHaveLength(1);
      expect(Object.keys(summaryOf(recorded))).toEqual(['run', 'branch', 'pullRequest', 'outcomes', 'skipped', 'cost', 'skippedNotChecked']);
    });
  });

  describe('dryRunInATerminal', () => {
    let setup: Setup;
    let recorded: Recorded;
    let exitCode: number;

    beforeAll(async () => {
      setup = await setUp();
      const built = depsFor(MODEL_ENV, await agentModel(), createFakeGitHub(), { terminal: A_TERMINAL });
      recorded = built.recorded;
      exitCode = await factory(['--server', setup.dir, ...REPORT, '--dry-run'], built.deps);
    }, TIMEOUT_MS);

    afterAll(async () => {
      await setup.cleanup();
    });

    it('factory_dryRunInATerminal_showsTheWorkItemsThenTheCommitAndBranch', () => {
      expect(exitCode).toBe(0);
      expect(recorded.stderr[0]).toContain('factory · orders · 1 work item · dry run');
      expect(recorded.stderr.at(-1)).toMatch(/list_orders {2}tool-design {2}tester ✓ {2}specialist ✓ {2}checks ✓ {2}review ✓ {2}committed [0-9a-f]{7}/);
      expect(recorded.stderr.at(-1)).toContain(`→ ${BRANCH}`);
    });

    it('factory_dryRunInATerminal_stillPrintsTheJsonLineToStdout', () => {
      expect(recorded.stdout).toHaveLength(1);
      expect(summaryOf(recorded).outcomes.map((outcome) => outcome.status)).toEqual(['committed']);
    });
  });

  describe('dryRunInteractive', () => {
    let setup: Setup;
    let recorded: Recorded;
    let exitCode: number;

    beforeAll(async () => {
      setup = await setUp();
      const built = depsFor(MODEL_ENV, await agentModel(), createFakeGitHub(), { terminal: INTERACTIVE });
      recorded = built.recorded;
      exitCode = await factory(['--server', setup.dir, ...REPORT, '--dry-run'], built.deps);
    }, TIMEOUT_MS);

    afterAll(async () => {
      await setup.cleanup();
    });

    it('factory_dryRunWithStdoutATerminal_drawsTheProgressOnStdoutWithoutTheJson', () => {
      expect(exitCode).toBe(0);
      expect(recorded.stderr).toEqual([]);
      expect(recorded.stdout[0]).toContain('factory · orders · 1 work item · dry run');
      expect(recorded.stdout.at(-1)).toContain('1 committed · 0 for a person');
      expect(recorded.stdout.some((text) => text.startsWith('{'))).toBe(false);
    });
  });

  describe('realRun', () => {
    let setup: Setup;
    let github: FakeGitHub;
    let recorded: Recorded;
    let exitCode: number;

    beforeAll(async () => {
      setup = await setUp();
      github = createFakeGitHub();
      const built = depsFor(WITH_TOKEN, await agentModel(), github);
      recorded = built.recorded;
      exitCode = await factory(['--server', setup.dir, ...REPORT], built.deps);
    }, TIMEOUT_MS);

    afterAll(async () => {
      await setup.cleanup();
    });

    it('factory_realRun_pushesTheBranchAndOpensOneDraftPullRequest', async () => {
      expect(recorded.stderr).toEqual([]);
      expect(exitCode).toBe(0);
      expect(recorded.tokens).toEqual(['fake-github-token']);
      expect(github.pullRequests).toEqual([expect.objectContaining({ repo: 'acme/orders-mcp', base: 'main', branch: BRANCH })]);
      expect(summaryOf(recorded).pullRequest).toBe(github.pullRequests[0]?.url);
      expect(await git(setup.remote, 'rev-parse', BRANCH)).toBe(await git(setup.repo, 'rev-parse', BRANCH));
    });
  });

  describe('secondRun', () => {
    let setup: Setup;
    let github: FakeGitHub;
    let first: Summary;

    beforeAll(async () => {
      setup = await setUp();
      github = createFakeGitHub();
      const built = depsFor(WITH_TOKEN, await agentModel(), github);
      await factory(['--server', setup.dir, ...REPORT], built.deps);
      first = summaryOf(built.recorded);
    }, TIMEOUT_MS);

    afterAll(async () => {
      await setup.cleanup();
    });

    let day = 1;
    const secondRun = async (...flags: string[]) => {
      day += 1;
      const built = depsFor(WITH_TOKEN, unusedModel(), github, { now: `2026-10-${String(day).padStart(2, '0')}T09:30:00.000Z` });
      const exitCode = await factory(['--server', setup.dir, ...REPORT, ...flags], built.deps);
      return { exitCode, summary: summaryOf(built.recorded), stderr: built.recorded.stderr };
    };

    const committedFindings = async (): Promise<string[]> => {
      const run = JSON.parse(await readFile(first.run, 'utf8')) as CodeFactoryRun;
      return run.workItems.flatMap((workItem) => workItem.findings.map((finding) => finding.id));
    };

    it('factory_secondRunWhileThePullRequestIsOpen_opensNoPullRequestAndListsTheFindingInFlight', async () => {
      const { exitCode, summary, stderr } = await secondRun();

      expect(stderr).toEqual([]);
      expect(exitCode).toBe(0);
      expect(summary.outcomes).toEqual([]);
      expect(summary.pullRequest).toBeUndefined();
      expect(summary.skipped).toEqual((await committedFindings()).map((finding) => ({ finding, reason: 'in-flight', pullRequest: first.pullRequest })));
      expect(github.pullRequests).toHaveLength(1);
    });

    it('factory_secondRunAfterThePullRequestWasClosed_listsTheFindingRejected', async () => {
      github.setStatus(first.pullRequest ?? '', { state: 'closed', comments: [] });

      const { summary } = await secondRun();

      expect(summary.outcomes).toEqual([]);
      expect(summary.skipped.map((skipped) => skipped.reason)).toEqual((await committedFindings()).map(() => 'rejected'));
    });

    it('factory_includeRejected_skipsNothing', async () => {
      github.setStatus(first.pullRequest ?? '', { state: 'closed', comments: [] });

      const { summary } = await secondRun('--include-rejected');

      expect(summary.skipped).toEqual([]);
      expect(summary.outcomes).toHaveLength(1);
    });

    it('factory_secondRunAfterThePullRequestMerged_skipsNothing', async () => {
      github.setStatus(first.pullRequest ?? '', { state: 'merged', comments: [] });

      const { summary } = await secondRun();

      expect(summary.skipped).toEqual([]);
      expect(summary.outcomes).toHaveLength(1);
    });
  });

  describe('refusals', () => {
    let setup: Setup;

    beforeAll(async () => {
      setup = await setUp();
    });

    afterAll(async () => {
      await setup.cleanup();
    });

    it('factory_dirtyRepo_exits1WithDirtyWorkingTreeBeforeAnyModelCall', async () => {
      await writeFile(join(setup.repo, 'scratch.txt'), 'uncommitted\n');
      const model = await agentModel();
      const { deps, recorded } = depsFor(MODEL_ENV, model, createFakeGitHub());

      try {
        const exitCode = await factory(['--server', setup.dir, ...REPORT, '--dry-run'], deps);

        expect(exitCode).toBe(1);
        expect(recorded.stderr.join('\n')).toContain('has uncommitted changes');
        expect(model.calls).toEqual([]);
      } finally {
        await rm(join(setup.repo, 'scratch.txt'));
      }
    });

    it('factory_realRunWithoutGitHubToken_exits1BeforeTheRun', async () => {
      const model = await agentModel();
      const { deps, recorded } = depsFor(MODEL_ENV, model, createFakeGitHub());

      const exitCode = await factory(['--server', setup.dir, ...REPORT], deps);

      expect(exitCode).toBe(1);
      expect(recorded.stderr.join('\n')).toContain('GITHUB_TOKEN');
      expect(model.calls).toEqual([]);
      expect(await git(setup.repo, 'branch', '--list', 'code-factory/*')).toBe('');
    });

    it('factory_missingModelVariable_exits1NamingIt', async () => {
      const { deps, recorded } = depsFor({ ...MODEL_ENV, ADAPT_MODEL_REVIEWER: '' }, unusedModel(), createFakeGitHub());

      const exitCode = await factory(['--server', setup.dir, ...REPORT, '--dry-run'], deps);

      expect(exitCode).toBe(1);
      expect(recorded.stderr.join('\n')).toContain('ADAPT_MODEL_REVIEWER');
    });

    it.each([
      ['no --report', ['--dry-run']],
      ['a --max-cost that is not a positive number', [...REPORT, '--max-cost', 'lots']],
      ['a --max-cost of zero', [...REPORT, '--max-cost', '0']],
    ])('factory_%s_exits2WithUsage', async (_name, args) => {
      const { deps, recorded } = depsFor(MODEL_ENV, unusedModel(), createFakeGitHub());

      const exitCode = await factory(['--server', setup.dir, ...args], deps);

      expect(exitCode).toBe(2);
      expect(recorded.stderr.join('\n')).toContain('Usage: self-maintaining-mcp factory');
    });

    it('factory_workItemDeadLettered_exits1AndWritesTheDeadLetter', async () => {
      const { deps, recorded } = depsFor(MODEL_ENV, unusedModel(), createFakeGitHub());

      const exitCode = await factory(['--server', setup.dir, ...REPORT, '--dry-run'], deps);

      expect(exitCode).toBe(1);
      expect(summaryOf(recorded).outcomes.map((outcome) => outcome.status)).toEqual(['dead-lettered']);
      expect((await readFile(join(setup.dir, 'dead-letters.jsonl'), 'utf8')).trim().split('\n')).toHaveLength(1);
    }, TIMEOUT_MS);
  });
});

