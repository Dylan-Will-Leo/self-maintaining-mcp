import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { createFakeGitHub, type FakeGitHub } from '../../test/fake-github.js';
import { createFakeModel, unusedModel } from '../../test/fake-model.js';
import {
  createRepoFixture,
  fixtureToolLister,
  loadAdaptSettingsFixture,
  loadAgentLlmFixture,
  loadConfigFixture,
  loadReportFixture,
  loadUsageLogFixture,
} from '../../test/fixtures.js';
import { createMemoryDeadLetterSink, defaultAnalysers, runAdapt } from '../mcp/index.js';
import { createGitClient } from './git-client.js';
import { InvalidReport } from './intake.js';
import { createFileMemoryStore } from './memory-store.js';
import type { ToolLister } from './rerun.js';
import { type CodeFactoryRun, type RunCodeFactoryDeps, runCodeFactory } from './run-code-factory.js';
import { DirtyWorkingTree } from './workspace.js';

const run = promisify(execFile);

const git = async (cwd: string, ...args: string[]): Promise<string> => (await run('git', args, { cwd })).stdout.trim();

const MEMORY = resolve(import.meta.dirname, '../../memory');
const NODE_MODULES = resolve(import.meta.dirname, '../../node_modules');
const BRANCH = 'code-factory/orders-2026-10-01';
const GITHUB_REPO = 'fake-org/orders-mcp';
const TOOL_SCHEMA_FINDING = '3ab4863a3b93ac58';
const RUG_PULL_FINDING = '8ac9ff283749f5e1';
const TIMEOUT_MS = 120_000;

const clock = () => new Date('2026-10-01T09:30:00.000Z');
const settings = await loadAdaptSettingsFixture();
const events = await loadUsageLogFixture('healthy');
const looseSchema = await loadReportFixture('loose-schema');
const healthy = await loadReportFixture('healthy');
const changePatch = await loadAgentLlmFixture('tool-design-change');

const agentModel = async (overrides: Readonly<Record<string, unknown>> = {}) =>
  createFakeModel({
    'tester-write': await loadAgentLlmFixture('tester-write'),
    'tool-design-change': await loadAgentLlmFixture('tool-design-change'),
    'reviewer-review': await loadAgentLlmFixture('reviewer-review'),
    ...overrides,
  });

const everyAgent = (model: BaseChatModel): RunCodeFactoryDeps['models'] => ({
  tester: model,
  reviewer: model,
  'tool-design': model,
  'tool-performance': model,
  'access-control': model,
  'security-hardening': model,
  'api-compatibility': model,
  'api-coverage': model,
});

const depsWith = (model: BaseChatModel, github: FakeGitHub): RunCodeFactoryDeps => ({
  models: everyAgent(model),
  run,
  git: createGitClient(run),
  github,
  memory: createFileMemoryStore(MEMORY),
  tools: fixtureToolLister,
  adapt: { settings, model: unusedModel(), events },
  clock,
});

type Repo = { readonly path: string; readonly remote: string; readonly cleanup: () => Promise<void> };

async function aRepoWithRemote(mcp: string): Promise<Repo> {
  const repo = await createRepoFixture({ mcp, config: 'healthy' });
  const remote = await mkdtemp(join(tmpdir(), 'remote-'));
  await git(remote, 'init', '--quiet', '--bare');
  await git(repo.path, 'remote', 'add', 'origin', remote);
  return { path: repo.path, remote, cleanup: async () => Promise.all([repo.cleanup(), rm(remote, { recursive: true, force: true })]).then(() => undefined) };
}

const branchesOf = (repo: string) => git(repo, 'branch', '--list', '--format=%(refname:short)');

describe('runCodeFactory', () => {
  describe('looseSchemaReport', () => {
    let repo: Repo;
    let github: FakeGitHub;
    let result: CodeFactoryRun;
    let checkout: string;

    beforeAll(async () => {
      repo = await aRepoWithRemote('loose-schema');
      github = createFakeGitHub();
      result = await runCodeFactory({ reports: [looseSchema], repo: repo.path, githubRepo: GITHUB_REPO }, depsWith(await agentModel(), github));
      checkout = await mkdtemp(join(tmpdir(), 'checkout-'));
      await rm(checkout, { recursive: true });
      await git(repo.path, 'worktree', 'add', '--quiet', checkout, BRANCH);
      await symlink(NODE_MODULES, join(checkout, 'node_modules'), 'junction');
    }, TIMEOUT_MS);

    afterAll(async () => {
      await rm(checkout, { recursive: true, force: true });
      await repo.cleanup();
    });

    it('runCodeFactory_looseSchemaReport_opensOnePullRequestWithOneCommit', async () => {
      const commits = (await git(repo.path, 'log', '--format=%H', `main..${BRANCH}`)).split('\n');

      expect(github.pullRequests).toEqual([expect.objectContaining({ repo: GITHUB_REPO, branch: BRANCH })]);
      expect(result.pullRequest).toBe(github.pullRequests[0]?.url);
      expect(commits).toEqual([await git(repo.remote, 'rev-parse', BRANCH)]);
      expect(await git(repo.remote, 'log', '-1', '--format=%B', BRANCH)).toContain(TOOL_SCHEMA_FINDING);
    });

    it('runCodeFactory_looseSchemaReport_commitsAWorkItemThatPassesEveryCheck', async () => {
      expect(result.outcomes).toEqual([
        {
          workItem: result.workItems[0]?.id,
          status: 'committed',
          commit: await git(repo.remote, 'rev-parse', BRANCH),
          reviewRounds: 1,
          checks: [
            { command: 'npm test', passed: true },
            { command: 'npm run lint', passed: true },
            { command: 'npm run typecheck', passed: true },
          ],
          rerun: { analysers: ['tool-schema'], remaining: [], toConfirm: [] },
          comments: expect.arrayContaining([expect.stringContaining('read-only')]),
        },
      ]);
    });

    it('runCodeFactory_looseSchemaReport_rerunOnChangedServerReportsNoToolSchemaFindingOnListOrders', async () => {
      const { config, permissions, toolSnapshot } = await loadConfigFixture('healthy');
      const report = await runAdapt(
        { window: looseSchema.window, tools: await fixtureToolLister.listTools(checkout), config, permissions, toolSnapshot, events },
        { settings, analysers: defaultAnalysers(settings), clock, model: createFakeModel(), deadLetters: createMemoryDeadLetterSink() },
      );

      expect(report.findings.filter((f) => f.analyser === 'tool-schema' && f.target.name === 'list_orders')).toEqual([]);
    });

    it('runCodeFactory_looseSchemaReport_commitUpdatesToolSnapshotToNewToolList', async () => {
      const changed = await git(checkout, 'diff', '--name-only', 'main', BRANCH);
      const snapshot: unknown = parseYaml(await readFile(join(checkout, 'tool-snapshot.yaml'), 'utf8'));

      expect(changed.split('\n')).toContain('tool-snapshot.yaml');
      expect(snapshot).toEqual({ approvedAt: '2026-10-01T09:30:00.000Z', tools: await fixtureToolLister.listTools(checkout) });
    });

    it('runCodeFactory_looseSchemaReport_bodyListsToolSchemaAsFixedAndRugPullAsLeftForAPerson', () => {
      const body = github.pullRequests[0]?.body ?? '';
      const [fixed = '', leftForPerson = ''] = body.split('## Left for a person');

      expect(fixed).toContain(TOOL_SCHEMA_FINDING);
      expect(fixed).not.toContain(RUG_PULL_FINDING);
      expect(leftForPerson).toContain(RUG_PULL_FINDING);
    });

    it('runCodeFactory_looseSchemaReport_leavesRepoOnMainAndClean', async () => {
      expect({ branch: await git(repo.path, 'branch', '--show-current'), status: await git(repo.path, 'status', '--porcelain') }).toEqual({
        branch: 'main',
        status: '',
      });
    });
  });

  describe('noCommit', () => {
    const cleanups: (() => Promise<void>)[] = [];

    afterEach(async () => {
      await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
    });

    const aRepo = async (mcp: string): Promise<Repo> => {
      const repo = await aRepoWithRemote(mcp);
      cleanups.push(repo.cleanup);
      return repo;
    };

    it('runCodeFactory_healthyReport_opensNoPullRequestAndLeavesNoBranch', async () => {
      const repo = await aRepo('healthy');
      const github = createFakeGitHub();

      const result = await runCodeFactory({ reports: [healthy], repo: repo.path, githubRepo: GITHUB_REPO }, depsWith(unusedModel(), github));

      expect({ outcomes: result.outcomes, pullRequest: result.pullRequest, pullRequests: github.pullRequests, branches: await branchesOf(repo.path) }).toEqual({
        outcomes: [],
        pullRequest: undefined,
        pullRequests: [],
        branches: 'main',
      });
    });

    it.each([
      ['ReviewerRequestsChanges', { 'reviewer-review': { verdict: 'changes-requested', comments: ['src/server.ts:50 keeps the old status check.'] } }, 'reviewer', 'review', /keeps the old status check/],
      ['SpecialistOutputMalformed', { 'tool-design-change': { patch: 42 } }, 'tool-design', 'change', /patch/],
      ['TesterPatchDoesNotApply', { 'tester-write': { patch: 'not a diff' } }, 'tester', 'write', /does not apply/],
      ['TesterPatchChangesSource', { 'tester-write': changePatch }, 'tester', 'write', /only test files.*src\/server\.ts/],
    ])(
      'runCodeFactory_%s_deadLettersWorkItemAndOpensNoPullRequest',
      async (_, responses, agent, step, reason) => {
        const repo = await aRepo('loose-schema');
        const github = createFakeGitHub();

        const result = await runCodeFactory({ reports: [looseSchema], repo: repo.path, githubRepo: GITHUB_REPO }, depsWith(await agentModel(responses), github));

        expect(result.outcomes).toEqual([
          { workItem: result.workItems[0]?.id, status: 'dead-lettered', agent, step, deadLetter: expect.stringMatching(/^[0-9a-f]{16}$/), reason: expect.stringMatching(reason) },
        ]);
        expect({ pullRequests: github.pullRequests, branches: await branchesOf(repo.path), status: await git(repo.path, 'status', '--porcelain') }).toEqual({
          pullRequests: [],
          branches: 'main',
          status: '',
        });
      },
      TIMEOUT_MS,
    );

    it(
      'runCodeFactory_snapshotUpdateFails_deadLettersWorkItemAndLeavesNoBranch',
      async () => {
        const repo = await aRepo('loose-schema');
        const github = createFakeGitHub();
        let calls = 0;
        const failsOnSnapshot: ToolLister = {
          listTools: async (worktree) => {
            calls += 1;
            if (calls === 3) throw new Error('listTools failed');
            return fixtureToolLister.listTools(worktree);
          },
        };

        const result = await runCodeFactory(
          { reports: [looseSchema], repo: repo.path, githubRepo: GITHUB_REPO },
          { ...depsWith(await agentModel(), github), tools: failsOnSnapshot },
        );

        expect(result.outcomes).toEqual([expect.objectContaining({ status: 'dead-lettered', agent: 'orchestrator', step: 'commit', reason: 'listTools failed' })]);
        expect({ pullRequests: github.pullRequests, branches: await branchesOf(repo.path) }).toEqual({ pullRequests: [], branches: 'main' });
      },
      TIMEOUT_MS,
    );

    it('runCodeFactory_reportsForTwoServers_throwsInvalidReport', async () => {
      const repo = await aRepo('loose-schema');

      await expect(
        runCodeFactory({ reports: [looseSchema, { ...healthy, server: 'billing' }], repo: repo.path, githubRepo: GITHUB_REPO }, depsWith(unusedModel(), createFakeGitHub())),
      ).rejects.toThrow(InvalidReport);
      expect(await branchesOf(repo.path)).toBe('main');
    });

    it('runCodeFactory_dirtyRepo_throwsDirtyWorkingTreeAndCallsNoModel', async () => {
      const repo = await aRepo('loose-schema');
      await writeFile(join(repo.path, 'server.yaml'), 'edited\n');
      const github = createFakeGitHub();

      await expect(runCodeFactory({ reports: [looseSchema], repo: repo.path, githubRepo: GITHUB_REPO }, depsWith(unusedModel(), github))).rejects.toThrow(DirtyWorkingTree);
      expect({ pullRequests: github.pullRequests, branches: await branchesOf(repo.path) }).toEqual({ pullRequests: [], branches: 'main' });
    });
  });
});
