import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeEmbeddings } from '../../test/fake-embeddings.js';
import { createFakeGitHub, type FakeGitHub } from '../../test/fake-github.js';
import { createFakeModel, routeByPrompt, unusedModel } from '../../test/fake-model.js';
import { createMemoryRepoFixture, fixtureToolLister, loadAdaptSettingsFixture, loadAgentLlmFixture } from '../../test/fixtures.js';
import { FIXTURE_CASES } from './fixture-cases.js';
import { createFixtureCheck } from './fixture-check.js';
import { createGitClient } from './git-client.js';
import { type FixtureCheck, type LearningLoopDeps, runLearningLoop } from './learning-loop.js';
import { createFileMemoryStore, type Lesson, type MemoryAgent, parseLessonsFile, renderLessonsFile } from './memory-store.js';
import { type Trace, TraceSchema } from './trace.js';
import { createSqliteWorkHistory } from './work-history.js';
import { DirtyWorkingTree } from './workspace.js';

const run = promisify(execFile);

const git = async (cwd: string, ...args: string[]): Promise<string> => (await run('git', args, { cwd })).stdout.trim();

const clock = () => new Date('2026-11-13T09:00:00.000Z');
const BRANCH = 'learning-loop/tool-design-2026-11-13';
const GITHUB_REPO = 'fake-org/self-maintaining-mcp';
const LESSONS_FILE = 'agents/tool-design/lessons.md';
const RECURRING_COMMENT = 'Say which values each parameter takes in its description.';

const traceId = (...parts: string[]): string => createHash('sha256').update(parts.join(':')).digest('hex').slice(0, 16);

type Review = { readonly verdict: 'approved' | 'changes-requested'; readonly comments: readonly string[] };

type WorkItemTraces = {
  readonly run: string;
  readonly lessons: number;  // the lessons version the specialist loaded
  readonly reviews?: readonly Review[];
  readonly outcome?: 'merged' | 'closed' | 'changes-requested';
  readonly peopleSaid?: readonly string[];
};

// One tool-design work item: its change step, each review, and the PR outcome once the PR closed.
function tracesOf({ run: runId, lessons, reviews = [{ verdict: 'approved', comments: ['Looks right.'] }], outcome, peopleSaid = [] }: WorkItemTraces): Trace[] {
  const workItem = traceId(runId, 'work-item');
  const base = { run: runId, workItem, ts: '2026-11-01T00:00:00.000Z', toolCalls: [] };
  return [
    { ...base, id: traceId(runId, 'change'), agent: 'tool-design', step: 'change', versions: { skill: 1, lessons, analyserSkills: { 'tool-schema': 1 }, prompt: 2 }, diffSummary: 'src/server.ts +3 -1', result: 'passed' },
    ...reviews.map((review, i) => ({ ...base, id: traceId(runId, 'review', String(i)), agent: 'reviewer', step: 'review', versions: { skill: 1, lessons: 1, prompt: 2 }, result: review.verdict, comments: review.comments })),
    ...(outcome === undefined
      ? []
      : [{ ...base, id: traceId(runId, 'outcome'), agent: 'orchestrator', step: 'outcome', commit: traceId(runId, 'commit'), versions: {}, toolCalls: [], outcome: { pr: outcome, comments: peopleSaid.map((body) => ({ path: 'src/server.ts', body })) } }]),
  ].map((trace) => TraceSchema.parse(trace));
}

const aLesson = (id: string, addedIn: number): Lesson => ({ id, text: `Lesson ${id}.`, sources: [traceId('earlier', id)], addedIn });

const lessonsFile = (version: number, lessons: readonly Lesson[]) =>
  renderLessonsFile({ name: 'tool-design lessons', version, description: 'Fixture lessons for tool-design.', lessons: [...lessons] });

// Three work items at lessons version 2, each asked the same change once.
const recurringComment = ['run-a', 'run-b', 'run-c'].flatMap((runId) =>
  tracesOf({ run: runId, lessons: 2, reviews: [{ verdict: 'changes-requested', comments: [RECURRING_COMMENT] }, { verdict: 'approved', comments: ['Fixed.'] }], outcome: 'merged' }),
);
const recurringReviewIds = ['run-a', 'run-b', 'run-c'].map((runId) => traceId(runId, 'review', '0'));

const RENAME_COMMENT = "Don't rename tools: agents call them by name.";
const rejectedOutcomeIds = ['run-p', 'run-q'].map((runId) => traceId(runId, 'outcome'));

// Every fixture passes with one review round, unless a lesson's text matches failsOn.
const fixtureCheck = (failsOn?: RegExp): FixtureCheck => async (memory) => {
  const { lessons } = await memory.load('tool-design', 'orders');
  const passed = failsOn === undefined || !lessons.some((lesson) => failsOn.test(lesson.text));
  return [{ fixture: 'loose-schema', passed, reviewRounds: 1 }];
};

const settings = await loadAdaptSettingsFixture();
const rules = settings.analysers['secret-exposure'];

// The traces as built, or written to the work history database and read back, which must change nothing.
const TRACE_SOURCES = {
  array: (traces: readonly Trace[]) => Promise.resolve([...traces]),
  database: async (traces: readonly Trace[]) => {
    const history = createSqliteWorkHistory({ path: ':memory:', embedder: createFakeEmbeddings(), rules });
    for (const trace of traces) await history.write(trace);
    const read = await history.readTraces();
    history.close();
    return read;
  },
};

describe.each(Object.entries(TRACE_SOURCES))('runLearningLoop with traces from %s', (_, tracesFrom) => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
  });

  const aMemoryRepo = async (lessons: string) => {
    const repo = await createMemoryRepoFixture({ [LESSONS_FILE]: lessons });
    const remote = await mkdtemp(join(tmpdir(), 'remote-'));
    await git(remote, 'init', '--quiet', '--bare');
    await git(repo.path, 'remote', 'add', 'origin', remote);
    cleanups.push(repo.cleanup, () => rm(remote, { recursive: true, force: true }));
    return repo.path;
  };

  const depsFor = (repo: string, overrides: Partial<LearningLoopDeps> & { github?: FakeGitHub } = {}): LearningLoopDeps => ({
    traces: [],
    model: unusedModel(),
    memory: createFileMemoryStore(join(repo, 'memory')),
    check: fixtureCheck(),
    repo,
    githubRepo: GITHUB_REPO,
    git: createGitClient(run),
    github: createFakeGitHub(),
    clock,
    ...overrides,
  });

  const branchLessons = async (repo: string) => parseLessonsFile(LESSONS_FILE, await git(repo, 'show', `${BRANCH}:memory/${LESSONS_FILE}`));

  it('runLearningLoop_commentRecurringInThreeWorkItems_opensAPullRequestProposingOneLessonCitingThem', async () => {
    const repo = await aMemoryRepo(lessonsFile(2, [aLesson('kept', 1)]));
    const github = createFakeGitHub();
    const model = createFakeModel({ 'learner-propose': await loadAgentLlmFixture('learner-propose') });

    const result = await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(recurringComment), model, github }));

    expect(result.kept).toEqual([{ kind: 'add-lesson', text: expect.stringContaining('values it takes'), sources: recurringReviewIds }]);
    expect(result.pullRequest).toBe(github.pullRequests[0]?.url);
    expect(github.pullRequests[0]).toEqual(expect.objectContaining({ repo: GITHUB_REPO, base: 'main', branch: BRANCH }));
    expect(await branchLessons(repo)).toEqual(
      expect.objectContaining({ version: 3, lessons: [aLesson('kept', 1), { id: expect.stringMatching(/^lesson-[0-9a-f]{8}$/), text: result.kept[0]?.kind === 'add-lesson' ? result.kept[0].text : '', sources: recurringReviewIds, addedIn: 3 }] }),
    );
  });

  it('runLearningLoop_pullRequest_changesOnlyMemoryFilesAndBumpsEachVersion', async () => {
    const repo = await aMemoryRepo(lessonsFile(2, []));
    const model = createFakeModel({ 'learner-propose': await loadAgentLlmFixture('learner-propose') });

    await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(recurringComment), model }));

    const changed = (await git(repo, 'diff', '--name-only', 'main', BRANCH)).split('\n');
    expect(changed).toEqual([`memory/${LESSONS_FILE}`]);
    expect((await branchLessons(repo)).version).toBe(parseLessonsFile(LESSONS_FILE, await git(repo, 'show', `main:memory/${LESSONS_FILE}`)).version + 1);
  });

  it('runLearningLoop_proposalThatFailsAFixture_dropsItAndListsItAsDroppedInThePullRequest', async () => {
    const repo = await aMemoryRepo(lessonsFile(2, []));
    const github = createFakeGitHub();
    const model = createFakeModel({ 'learner-propose': await loadAgentLlmFixture('learner-propose-two-lessons') });

    const result = await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(recurringComment), model, github, check: fixtureCheck(/skip the tester/i) }));

    expect(result.kept.map((p) => p.kind === 'add-lesson' && p.text)).toEqual([expect.stringContaining('values it takes')]);
    expect(result.dropped).toEqual([{ proposal: expect.objectContaining({ kind: 'add-lesson', text: expect.stringMatching(/skip the tester/i) }), reason: 'fixture loose-schema fails with it' }]);
    const [, dropped = ''] = (github.pullRequests[0]?.body ?? '').split('## Dropped');
    expect(dropped).toMatch(/skip the tester.*fixture loose-schema fails with it/is);
  });

  it('runLearningLoop_proposalNeedingMoreReviewRounds_dropsIt', async () => {
    const repo = await aMemoryRepo(lessonsFile(2, []));
    const model = createFakeModel({ 'learner-propose': await loadAgentLlmFixture('learner-propose') });
    const slower: FixtureCheck = async (memory) => [{ fixture: 'loose-schema', passed: true, reviewRounds: (await memory.load('tool-design', 'orders')).lessons.length + 1 }];

    const result = await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(recurringComment), model, check: slower }));

    expect(result.kept).toEqual([]);
    expect(result.dropped.map((d) => d.reason)).toEqual(['fixture loose-schema needs 2 review rounds with it, not 1']);
    expect(result.pullRequest).toBeUndefined();
  });

  it('runLearningLoop_lessonLoadedOnlyInRejectedRuns_proposesRemovingIt', async () => {
    const repo = await aMemoryRepo(lessonsFile(1, [aLesson('unhelpful', 1)]));
    const traces = ['run-x', 'run-y'].flatMap((runId) => tracesOf({ run: runId, lessons: 1, outcome: 'closed' }));

    const result = await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(traces), model: createFakeModel({ 'learner-propose': { lessons: [] } }) }));

    expect(result.kept).toEqual([{ kind: 'remove-lesson', lesson: 'unhelpful', reason: expect.stringContaining('2 runs'), sources: ['run-x', 'run-y'].map((runId) => traceId(runId, 'outcome')) }]);
    expect((await branchLessons(repo)).lessons).toEqual([]);
  });

  it('runLearningLoop_worseMergeRateAfterAVersionChange_proposesARollbackToThePreviousVersion', async () => {
    const repo = await aMemoryRepo(lessonsFile(2, [aLesson('older', 1), aLesson('newer', 2)]));
    const traces = [
      ...['run-1', 'run-2'].flatMap((runId) => tracesOf({ run: runId, lessons: 1, outcome: 'merged' })),
      ...['run-3', 'run-4'].flatMap((runId) => tracesOf({ run: runId, lessons: 2, outcome: 'closed' })),
    ];

    const result = await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(traces), model: createFakeModel({ 'learner-propose': { lessons: [] } }) }));

    expect(result.kept).toEqual([
      { kind: 'rollback', from: 2, to: 1, lessons: ['newer'], reason: expect.stringMatching(/merge rate 0% .* 100%/), sources: ['run-3', 'run-4'].map((runId) => traceId(runId, 'outcome')) },
    ]);
    expect((await branchLessons(repo)).lessons).toEqual([aLesson('older', 1)]);
  });

  it('runLearningLoop_commitsRejectedOnOneAnalyser_asksTheLearnerForALessonFromThem', async () => {
    const repo = await aMemoryRepo(lessonsFile(2, []));
    const traces = [
      ...tracesOf({ run: 'run-p', lessons: 2, outcome: 'closed', peopleSaid: [RENAME_COMMENT] }),
      ...tracesOf({ run: 'run-q', lessons: 2, outcome: 'changes-requested' }),
    ];
    const model = createFakeModel({ 'learner-propose': await loadAgentLlmFixture('learner-propose-rejected-commits') });

    const result = await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(traces), model }));

    expect(result.patterns).toEqual([
      { kind: 'rejected-commits', analyser: 'tool-schema', diffSummaries: ['src/server.ts +3 -1', 'src/server.ts +3 -1'], comments: [RENAME_COMMENT], sources: rejectedOutcomeIds },
    ]);
    expect(result.kept).toEqual([{ kind: 'add-lesson', text: expect.stringContaining('Keep the tool name'), sources: rejectedOutcomeIds }]);
    const [, human] = model.callsFor('learner-propose')[0]?.messages ?? [];
    expect(human?.text).toMatch(/<data name="patterns">[\s\S]*rejected-commits[\s\S]*Don't rename tools/);
  });

  it('runLearningLoop_oneRejectedCommit_isNoPattern', async () => {
    const repo = await aMemoryRepo(lessonsFile(2, []));
    const traces = [...tracesOf({ run: 'run-p', lessons: 2, outcome: 'closed' }), ...tracesOf({ run: 'run-q', lessons: 2, outcome: 'merged' })];

    expect((await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(traces) }))).patterns).toEqual([]);
  });

  it('runLearningLoop_modelCitesATraceNoPatternHolds_dropsTheProposal', async () => {
    const repo = await aMemoryRepo(lessonsFile(2, []));
    const model = createFakeModel({ 'learner-propose': { lessons: [{ text: 'Always add a cache.', sources: ['0000000000000000'] }] } });

    const result = await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(recurringComment), model }));

    expect(result.dropped).toEqual([{ proposal: expect.objectContaining({ text: 'Always add a cache.' }), reason: 'it cites traces no pattern holds: 0000000000000000' }]);
  });

  it('runLearningLoop_nothingToLearn_callsNoModelAndOpensNoPullRequest', async () => {
    const repo = await aMemoryRepo(lessonsFile(2, []));
    const github = createFakeGitHub();
    const traces = tracesOf({ run: 'run-ok', lessons: 2, outcome: 'merged' });

    const result = await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(traces), github }));

    expect(result).toEqual({ agent: 'tool-design', patterns: [], kept: [], dropped: [] });
    expect(github.pullRequests).toEqual([]);
    expect(await git(repo, 'branch', '--list', BRANCH)).toBe('');
  });

  it('runLearningLoop_dirtyRepo_throwsDirtyWorkingTree', async () => {
    const repo = await aMemoryRepo(lessonsFile(2, []));
    const model = createFakeModel({ 'learner-propose': await loadAgentLlmFixture('learner-propose') });
    await writeFile(join(repo, 'notes.txt'), 'uncommitted\n');

    await expect(runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(recurringComment), model }))).rejects.toThrow(DirtyWorkingTree);
  });

  it('runLearningLoop_patterns_passesCommentsToTheModelAsData', async () => {
    const repo = await aMemoryRepo(lessonsFile(2, []));
    const model = createFakeModel({ 'learner-propose': await loadAgentLlmFixture('learner-propose') });

    await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(recurringComment), model }));

    const [, human] = model.callsFor('learner-propose')[0]?.messages ?? [];
    expect(human?.text).toMatch(new RegExp(`<data name="patterns">[\\s\\S]*${RECURRING_COMMENT}`));
  });
});


describe('runLearningLoop with the fixture check', () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
  });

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

  // Each call costs US$1, and tool-design's costs US$10 once it loads a lesson naming the values a parameter takes.
  const agentModels = async (): Promise<Record<MemoryAgent, BaseChatModel>> => {
    const responses: Record<string, unknown> = {
      'tester-write': await loadAgentLlmFixture('tester-write'),
      'tool-design-change': await loadAgentLlmFixture('tool-design-change'),
      'reviewer-review': await loadAgentLlmFixture('reviewer-review'),
    };
    const cheap = createFakeModel(responses, { inputTokens: 1_000_000, outputTokens: 0 });
    const toolDesign = routeByPrompt('values it takes', createFakeModel(responses, { inputTokens: 10_000_000, outputTokens: 0 }), cheap);
    return { ...everyAgent<BaseChatModel>(cheap), 'tool-design': toolDesign };
  };

  it(
    'runLearningLoop_proposalThatSpendsTheCheckBudget_dropsIt',
    async () => {
      const repo = await createMemoryRepoFixture({ [LESSONS_FILE]: lessonsFile(2, []) });
      cleanups.push(repo.cleanup);
      const looseSchema = FIXTURE_CASES.filter((c) => c.fixture === 'loose-schema');
      const check = createFixtureCheck('tool-design', looseSchema, {
        root: join(import.meta.dirname, '../..'),
        models: await agentModels(),
        prices: everyAgent({ input: 1, output: 1 }),
        adapt: { settings, model: createFakeModel() },
        run,
        clock,
        tools: fixtureToolLister,
        maxCostUsd: 3,
      });

      const result = await runLearningLoop('tool-design', {
        traces: recurringComment,
        model: createFakeModel({ 'learner-propose': await loadAgentLlmFixture('learner-propose') }),
        memory: createFileMemoryStore(join(import.meta.dirname, '../../memory')),
        check,
        repo: repo.path,
        githubRepo: GITHUB_REPO,
        git: createGitClient(run),
        github: createFakeGitHub(),
        clock,
      });

      expect(result.kept).toEqual([]);
      expect(result.dropped.map((d) => d.reason)).toEqual(['fixture loose-schema fails with it']);
      expect(result.pullRequest).toBeUndefined();
    },
    240_000,
  );
});
