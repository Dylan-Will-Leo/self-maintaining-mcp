import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeGitHub } from '../../test/fake-github.js';
import { createFakeModel, type FakeUsage } from '../../test/fake-model.js';
import { createMemoryRepoFixture, createRepoFixture, fixtureToolLister, loadAdaptSettingsFixture, loadAgentLlmFixture } from '../../test/fixtures.js';
import { lessonsFile, TOOL_SCHEMA_SKILL, traceId, tracesOf } from '../../test/trace-fixtures.js';
import { parseUsageLog } from '../mcp/index.js';
import { createMemoryDeadLetterSink } from '../shared/index.js';
import { FIXTURE_CASES } from './fixture-cases.js';
import { createFixtureCheck, fixtureRepoToolLister } from './fixture-check.js';
import { createGitClient } from './git-client.js';
import { runLearningLoop } from './learning-loop.js';
import { createFileMemoryStore, type Lesson, type MemoryAgent } from './memory-store.js';
import type { ToolLister } from './rerun.js';
import { runCodeFactory } from './run-code-factory.js';
import { createMemoryTraceSink } from './trace.js';

const run = promisify(execFile);
const git = async (cwd: string, ...args: string[]): Promise<string> => (await run('git', args, { cwd })).stdout.trim();

const ROOT = resolve(import.meta.dirname, '../..');
const TIMEOUT_MS = 300_000;
const ONE_DOLLAR_A_CALL: FakeUsage = { inputTokens: 1_000_000, outputTokens: 0 };
const clock = () => new Date('2026-12-06T09:00:00.000Z');
const settings = await loadAdaptSettingsFixture();
const memory = createFileMemoryStore(join(ROOT, 'memory'));
const LOOSE_SCHEMA = FIXTURE_CASES.filter((c) => c.fixture === 'loose-schema');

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

const agentModel = async () =>
  createFakeModel(
    {
      'tester-write': await loadAgentLlmFixture('tester-write'),
      'tool-design-change': await loadAgentLlmFixture('tool-design-change'),
      'reviewer-review': await loadAgentLlmFixture('reviewer-review'),
    },
    ONE_DOLLAR_A_CALL,
  );

describe('code factory phase 3', () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
  });

  const runLooseSchema = async (tools: ToolLister) => {
    const [looseSchema] = LOOSE_SCHEMA;
    if (looseSchema === undefined) throw new Error('no loose-schema fixture case');
    const repo = await createRepoFixture(looseSchema.repo);
    cleanups.push(repo.cleanup);
    const [report, events] = await Promise.all([
      readFile(join(ROOT, 'fixtures', 'reports', looseSchema.report), 'utf8').then((text): unknown => JSON.parse(text)),
      readFile(join(ROOT, 'fixtures', 'logs', `${looseSchema.logs}.jsonl`), 'utf8').then(parseUsageLog),
    ]);
    const model = await agentModel();
    const result = await runCodeFactory(
      { reports: [report], repo: repo.path, githubRepo: 'fake-org/orders-mcp' },
      {
        models: everyAgent(model),
        prices: everyAgent({ input: 1, output: 1 }),
        run,
        git: { ...createGitClient(run), push: () => Promise.resolve() },
        github: createFakeGitHub(),
        memory,
        tools,
        adapt: { settings, model: createFakeModel(), events },
        clock,
        deadLetters: createMemoryDeadLetterSink(),
        traces: createMemoryTraceSink(),
      },
    );
    return { outcomes: result.outcomes.map(({ workItem, status, ...rest }) => ({ workItem, status, reviewRounds: 'reviewRounds' in rest ? rest.reviewRounds : 0, rerun: 'rerun' in rest ? rest.rerun : undefined })), cost: result.cost };
  };

  it(
    'runCodeFactory_looseSchemaThroughTheProcessToolLister_matchesTheInProcessToolLister',
    async () => {
      const throughProcess = await runLooseSchema(fixtureRepoToolLister(ROOT, settings.analysers['secret-exposure']));
      const inProcess = await runLooseSchema(fixtureToolLister);

      expect(throughProcess.outcomes).toEqual([expect.objectContaining({ status: 'committed', reviewRounds: 1 })]);
      expect(throughProcess).toEqual(inProcess);
    },
    TIMEOUT_MS,
  );

  it(
    'runLearningLoop_tracesHoldingEveryPattern_opensOnePullRequestWithOneProposalOfEachKind',
    async () => {
      const LESSONS_FILE = 'agents/tool-design/lessons.md';
      const SKILL_FILE = 'agents/tool-design/skills/tool-schema.md';
      const LESSON_COMMENT = 'Say which values each parameter takes in its description.';
      const SERVER_COMMENT = 'Put tool tests in test/tools/.';
      const asked = (runId: string, comment: string, server: string, lessons = 5) =>
        tracesOf({ run: runId, lessons, server, reviews: [{ verdict: 'changes-requested', comments: [comment] }, { verdict: 'approved', comments: ['Fixed.'] }], outcome: 'merged' });

      const serverRepo = await createRepoFixture({ mcp: 'healthy', config: 'healthy' });
      cleanups.push(serverRepo.cleanup);
      await writeFile(join(serverRepo.path, 'notes.md'), 'Describe the status values.\n');
      await git(serverRepo.path, 'add', '--all');
      await git(serverRepo.path, 'commit', '--quiet', '--message', 'fix(list_orders): tool-schema\n\nFindings:\n- list_orders.status takes any string (finding-0001)\n');
      const sha = await git(serverRepo.path, 'rev-parse', 'HEAD');

      const promotedRuns = ['run-p1', 'run-p2', 'run-p3', 'run-p4', 'run-p5'];
      const promotable: Lesson = { id: 'values', text: 'Name every value a parameter takes.', sources: promotedRuns.map((r) => traceId(r, 'review', '0')), addedIn: 2 };
      const lessonRuns = ['run-d', 'run-e', 'run-f'];
      const traces = [
        ...['run-a', 'run-b', 'run-c'].flatMap((r) => asked(r, SERVER_COMMENT, 'orders')),
        ...lessonRuns.map((r, i) => asked(r, LESSON_COMMENT, i === 0 ? 'billing' : 'orders')).flat(),
        ...promotedRuns.flatMap((r) => asked(r, LESSON_COMMENT, 'orders', 2)),
        ...tracesOf({ run: 'run-m', lessons: 5, server: 'orders', outcome: 'merged', commit: sha, ts: '2026-11-20T00:00:00.000Z' }),
      ];

      const repo = await createMemoryRepoFixture({ [LESSONS_FILE]: lessonsFile(5, [promotable]), [SKILL_FILE]: TOOL_SCHEMA_SKILL });
      const remote = await mkdtemp(join(tmpdir(), 'remote-'));
      cleanups.push(repo.cleanup, () => rm(remote, { recursive: true, force: true }));
      await git(remote, 'init', '--quiet', '--bare');
      await git(repo.path, 'remote', 'add', 'origin', remote);

      const lessonSources = lessonRuns.map((r) => traceId(r, 'review', '0'));
      const learner = createFakeModel({
        'learner-propose': { lessons: [{ text: 'Describe each parameter with the values it takes.', sources: lessonSources }] },
        'learner-promote': await loadAgentLlmFixture('learner-promote'),
        'learner-server-entry': await loadAgentLlmFixture('learner-server-entry'),
      });
      const github = createFakeGitHub();
      const check = createFixtureCheck('tool-design', LOOSE_SCHEMA, {
        root: ROOT,
        models: everyAgent(await agentModel()),
        prices: everyAgent({ input: 1, output: 1 }),
        adapt: { settings, model: createFakeModel() },
        run,
        clock,
        tools: fixtureToolLister,
        maxCostUsd: 10,
      });

      const result = await runLearningLoop('tool-design', {
        traces,
        model: learner,
        memory,
        check,
        repo: repo.path,
        githubRepo: 'fake-org/self-maintaining-mcp',
        git: createGitClient(run),
        github,
        clock,
        examples: { serverRepos: new Map([['orders', serverRepo.path]]), rules: settings.analysers['secret-exposure'] },
      });

      expect(result.dropped).toEqual([]);
      expect(result.kept.map((proposal) => proposal.kind).toSorted()).toEqual(['add-example', 'add-lesson', 'add-server-entry', 'promote-lesson']);
      expect(github.pullRequests).toHaveLength(1);
      const branch = github.pullRequests[0]?.branch ?? '';
      expect(await git(repo.path, 'rev-list', '--count', `main..${branch}`)).toBe('1');
      expect((await git(repo.path, 'diff', '--name-only', 'main', branch)).split('\n')).toEqual([
        'memory/agents/tool-design/examples/tool-schema.md',
        `memory/${LESSONS_FILE}`,
        `memory/${SKILL_FILE}`,
        'memory/servers/orders/INDEX.md',
        'memory/servers/orders/tool-tests-folder.md',
      ]);
    },
    TIMEOUT_MS,
  );
});
