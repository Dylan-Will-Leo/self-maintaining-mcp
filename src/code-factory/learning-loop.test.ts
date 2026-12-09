import { execFile } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeEmbeddings } from '../../test/fake-embeddings.js';
import { createFakeGitHub, type FakeGitHub } from '../../test/fake-github.js';
import { createFakeModel, routeByPrompt, unusedModel } from '../../test/fake-model.js';
import { createMemoryRepoFixture, createRepoFixture, fixtureToolLister, loadAdaptSettingsFixture, loadAgentLlmFixture } from '../../test/fixtures.js';
import { lessonsFile, RECURRING_COMMENT, recurringComment, recurringReviewIds, TOOL_SCHEMA_SKILL, traceId, tracesOf } from '../../test/trace-fixtures.js';
import { FIXTURE_CASES } from './fixture-cases.js';
import { createFixtureCheck } from './fixture-check.js';
import { createGitClient } from './git-client.js';
import { type FixtureCheck, type LearningLoopDeps, runLearningLoop } from './learning-loop.js';
import { createFileMemoryStore, type Lesson, type MemoryAgent, parseExampleFile, parseLessonsFile, renderExampleFile } from './memory-store.js';
import { removeFixtureDir } from './repo-fixture.js';
import { type Trace } from './trace.js';
import { createSqliteWorkHistory } from './work-history.js';
import { DirtyWorkingTree } from './workspace.js';

const run = promisify(execFile);

const git = async (cwd: string, ...args: string[]): Promise<string> => (await run('git', args, { cwd })).stdout.trim();

const clock = () => new Date('2026-11-13T09:00:00.000Z');
// Each test makes git repos and pushes to a bare remote, which can take over Vitest's 5 s default on Windows runners.
const TIMEOUT_MS = 30_000;
const REMOVE = { recursive: true, force: true, maxRetries: 5 } as const;
vi.setConfig({ testTimeout: TIMEOUT_MS });
const BRANCH = 'learning-loop/tool-design-2026-11-13';
const GITHUB_REPO = 'fake-org/self-maintaining-mcp';
const LESSONS_FILE = 'agents/tool-design/lessons.md';

const aLesson = (id: string, addedIn: number): Lesson => ({ id, text: `Lesson ${id}.`, sources: [traceId('earlier', id)], addedIn });

const RENAME_COMMENT = "Don't rename tools: agents call them by name.";
const rejectedOutcomeIds = ['run-p', 'run-q'].map((runId) => traceId(runId, 'outcome'));

// Every fixture passes with one review round, unless a lesson's text matches failsOn.
const fixtureCheck = (failsOn?: RegExp): FixtureCheck => async (memory) => {
  const { lessons } = await memory.load('tool-design', 'orders');
  const passed = failsOn === undefined || !lessons.some((lesson) => failsOn.test(lesson.text));
  return [{ fixture: 'loose-schema', passed, reviewRounds: 1 }];
};

const EXAMPLE_FILE = 'agents/tool-design/examples/tool-schema.md';
const FAKE_KEY = 'sk-fake0000000000000000';
const COMMIT_MESSAGE = 'fix(list_orders): tool-schema\n\nFindings:\n- list_orders.status takes any string (finding-0001)\nSpecialist: tool-design\n';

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
    cleanups.push(repo.cleanup, () => removeFixtureDir(remote));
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

  // An MCP server repo with the code factory's commits on main, as after its PR merged.
  const aServerRepo = async () => {
    const repo = await createRepoFixture({ mcp: 'healthy', config: 'healthy' });
    cleanups.push(repo.cleanup);
    const commit = async (file: string, text: string): Promise<string> => {
      await writeFile(join(repo.path, file), text);
      await git(repo.path, 'add', '--all');
      await git(repo.path, 'commit', '--quiet', '--message', COMMIT_MESSAGE);
      return git(repo.path, 'rev-parse', 'HEAD');
    };
    return { path: repo.path, commit };
  };

  const branchExample = async (repo: string) => parseExampleFile(EXAMPLE_FILE, await git(repo, 'show', `${BRANCH}:memory/${EXAMPLE_FILE}`));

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

  it('runLearningLoop_pullRequest_showsTheAgentsScorecardAtBothVersions', async () => {
    const repo = await aMemoryRepo(lessonsFile(2, [aLesson('older', 1), aLesson('newer', 2)]));
    const github = createFakeGitHub();
    const traces = [
      ...['run-1', 'run-2'].flatMap((runId) => tracesOf({ run: runId, lessons: 1, outcome: 'merged' })),
      ...['run-3', 'run-4'].flatMap((runId) => tracesOf({ run: runId, lessons: 2, outcome: 'closed' })),
    ];

    await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(traces), github, model: createFakeModel({ 'learner-propose': { lessons: [] } }) }));

    const body = github.pullRequests[0]?.body ?? '';
    expect(body).toContain('## Scorecard');
    expect(body).toContain('| `tool-design` | 1 | 1 | 2 | 2 | 2 of 2 |');
    expect(body).toContain('| `tool-design` | 1 | 2 | 2 | 2 | 0 of 2 |');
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

    expect(result).toEqual({ agent: 'tool-design', scores: [expect.objectContaining({ agent: 'tool-design', lessonsVersion: 2, committed: 1, merged: 1 })], patterns: [], kept: [], dropped: [] });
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

  describe('promoting a lesson to an analyser skill', () => {
    const SKILL_FILE = 'agents/tool-design/skills/tool-schema.md';
    const PROMOTED_TEXT = 'Name every value a parameter takes, such as the statuses list_orders.status accepts.';
    const RUNS = ['run-1', 'run-2', 'run-3', 'run-4', 'run-5'];

    // A work item at lessons version 2 on the analyser, asked once for the change the lesson now covers, then merged.
    const askedOnce = (runId: string, analyser = 'tool-schema') =>
      tracesOf({ run: runId, lessons: 2, analyser, reviews: [{ verdict: 'changes-requested', comments: [RECURRING_COMMENT] }, { verdict: 'approved', comments: ['Fixed.'] }], outcome: 'merged' });
    const promotable = (sources: readonly string[], addedIn = 2): Lesson => ({ id: 'values', text: PROMOTED_TEXT, sources: [...sources], addedIn });
    const firstReviews = (runs: readonly string[]) => runs.map((runId) => traceId(runId, 'review', '0'));

    const aMemoryRepoWithSkill = async (lessons: string, skill = TOOL_SCHEMA_SKILL) => {
      const repo = await createMemoryRepoFixture({ [LESSONS_FILE]: lessons, [SKILL_FILE]: skill });
      const remote = await mkdtemp(join(tmpdir(), 'remote-'));
      await git(remote, 'init', '--quiet', '--bare');
      await git(repo.path, 'remote', 'add', 'origin', remote);
      cleanups.push(repo.cleanup, () => removeFixtureDir(remote));
      return repo.path;
    };

    it('runLearningLoop_lessonWithFiveSourcesOnOneAnalyserAcrossThreeVersions_proposesPromotingItInOneCommit', async () => {
      const sources = firstReviews(RUNS);
      const repo = await aMemoryRepoWithSkill(lessonsFile(5, [aLesson('kept', 1), promotable(sources)]));
      const promoted = await loadAgentLlmFixture('learner-promote');
      const model = createFakeModel({ 'learner-promote': promoted });

      const result = await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(RUNS.flatMap((runId) => askedOnce(runId))), model }));

      const { skill } = promoted as { skill: string };
      expect(result.kept).toEqual([{ kind: 'promote-lesson', lesson: 'values', text: PROMOTED_TEXT, analyser: 'tool-schema', skill, sources }]);
      expect(await git(repo, 'show', `${BRANCH}:memory/${SKILL_FILE}`)).toBe(skill.trimEnd());
      expect(await branchLessons(repo)).toEqual(expect.objectContaining({ version: 6, lessons: [aLesson('kept', 1)] }));
      expect((await git(repo, 'diff', '--name-only', 'main', BRANCH)).split('\n')).toEqual([`memory/${LESSONS_FILE}`, `memory/${SKILL_FILE}`]);
      expect(await git(repo, 'rev-list', '--count', `main..${BRANCH}`)).toBe('1');
      const [, human] = model.callsFor('learner-promote')[0]?.messages ?? [];
      expect(human?.text).toMatch(/<data name="skill">[\s\S]*## Typing a parameter/);
    });

    it.each([
      ['its sources spread across two analysers', [...RUNS.slice(0, 3).flatMap((r) => askedOnce(r)), ...RUNS.slice(3).flatMap((r) => askedOnce(r, 'tool-naming'))], firstReviews(RUNS), 2],
      ['only 4 sources', RUNS.slice(0, 4).flatMap((r) => askedOnce(r)), firstReviews(RUNS.slice(0, 4)), 2],
      ['only 2 versions old', RUNS.flatMap((r) => askedOnce(r)), firstReviews(RUNS), 3],
      ['a source no trace holds', RUNS.slice(0, 4).flatMap((r) => askedOnce(r)), [...firstReviews(RUNS.slice(0, 4)), traceId('gone', 'review')], 2],
    ] as const)('runLearningLoop_lessonWith %s_proposesNoPromotion', async (_, traces, sources, addedIn) => {
      const repo = await aMemoryRepoWithSkill(lessonsFile(5, [promotable(sources, addedIn)]));

      const result = await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(traces) }));

      expect(result.kept).toEqual([]);
    });

    it('runLearningLoop_analyserWithNoSkillFile_proposesNoPromotion', async () => {
      const repo = await aMemoryRepo(lessonsFile(5, [promotable(firstReviews(RUNS))]));

      const result = await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(RUNS.flatMap((runId) => askedOnce(runId))) }));

      expect(result.kept).toEqual([]);
    });

    const promotedSkill = async () => ((await loadAgentLlmFixture('learner-promote')) as { skill: string }).skill;

    it.each([
      ['drops a heading', (skill: string) => skill.replace('## Typing a parameter\n', ''), 'the new skill drops the heading "## Typing a parameter"'],
      ['changes the description', (skill: string) => skill.replace('description: How to fix tool-schema findings.', 'description: Something else.'), 'the new skill changes its frontmatter: description'],
      ['adds a frontmatter field', (skill: string) => skill.replace('version: 2\n', 'version: 2\nagents: [reviewer]\n'), expect.stringContaining('the new skill is invalid')],
      ['does not bump the version', (skill: string) => skill.replace('version: 2', 'version: 1'), 'the new skill changes its frontmatter: version'],
    ])('runLearningLoop_learnerSkillThat %s_dropsThePromotionWithItsReason', async (_, edit, reason) => {
      const repo = await aMemoryRepoWithSkill(lessonsFile(5, [promotable(firstReviews(RUNS))]));
      const model = createFakeModel({ 'learner-promote': { skill: edit(await promotedSkill()) } });

      const result = await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(RUNS.flatMap((runId) => askedOnce(runId))), model }));

      expect(result.kept).toEqual([]);
      expect(result.dropped).toEqual([{ proposal: expect.objectContaining({ kind: 'promote-lesson', lesson: 'values' }), reason }]);
      expect(result.pullRequest).toBeUndefined();
    });

    it('runLearningLoop_promotionThatFailsAFixture_dropsIt', async () => {
      const repo = await aMemoryRepoWithSkill(lessonsFile(5, [promotable(firstReviews(RUNS))]));
      const model = createFakeModel({ 'learner-promote': await loadAgentLlmFixture('learner-promote') });
      const check: FixtureCheck = async (memory) => {
        const { analyserSkill = '', lessons } = await memory.load('tool-design', 'orders', 'tool-schema');
        return [{ fixture: 'loose-schema', passed: !(analyserSkill.includes('Name every value') && lessons.length === 0), reviewRounds: 1 }];
      };

      const result = await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(RUNS.flatMap((runId) => askedOnce(runId))), model, check }));

      expect(result.kept).toEqual([]);
      expect(result.dropped).toEqual([{ proposal: expect.objectContaining({ kind: 'promote-lesson' }), reason: 'fixture loose-schema fails with it' }]);
    });
  });

  describe('server memory entries', () => {
    const TEST_FOLDER_COMMENT = 'Put tool tests in test/tools/.';
    const ENTRY_FILE = 'servers/orders/tool-tests-folder.md';
    const INDEX_FILE = 'servers/orders/INDEX.md';

    const askedOn = (runId: string, server: string) =>
      tracesOf({ run: runId, lessons: 2, server, reviews: [{ verdict: 'changes-requested', comments: [TEST_FOLDER_COMMENT] }, { verdict: 'approved', comments: ['Fixed.'] }], outcome: 'merged' });
    const onOrders = ['run-a', 'run-b', 'run-c'].flatMap((runId) => askedOn(runId, 'orders'));
    const entryModel = async () => createFakeModel({ 'learner-server-entry': await loadAgentLlmFixture('learner-server-entry') });

    it('runLearningLoop_commentRecurringOnThreeWorkItemsOfOneServer_proposesOneServerEntry', async () => {
      const repo = await aMemoryRepo(lessonsFile(2, []));
      const model = await entryModel();

      const result = await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(onOrders), model }));

      expect(result.patterns).toEqual([{ kind: 'recurring-comment', comment: TEST_FOLDER_COMMENT, server: 'orders', sources: recurringReviewIds }]);
      expect(result.kept).toEqual([
        { kind: 'add-server-entry', server: 'orders', title: 'Tool tests folder', description: 'where the orders repo keeps tool tests', text: expect.stringContaining('test/tools/'), agents: ['tool-design'], sources: recurringReviewIds },
      ]);
      expect(model.callsFor('learner-propose')).toEqual([]);
      expect((await git(repo, 'diff', '--name-only', 'main', BRANCH)).split('\n')).toEqual([`memory/${INDEX_FILE}`, `memory/${ENTRY_FILE}`]);
      const [, human] = model.callsFor('learner-server-entry')[0]?.messages ?? [];
      expect(human?.text).toMatch(/<data name="entries">[\s\S]*Review conventions/);
    });

    it('runLearningLoop_sameCommentAcrossTwoServers_proposesALessonInstead', async () => {
      const repo = await aMemoryRepo(lessonsFile(2, []));
      const model = createFakeModel({ 'learner-propose': { lessons: [{ text: 'Put tool tests in test/tools/.', sources: recurringReviewIds }] } });
      const traces = [...askedOn('run-a', 'orders'), ...askedOn('run-b', 'orders'), ...askedOn('run-c', 'billing')];

      const result = await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(traces), model }));

      expect(result.patterns).toEqual([{ kind: 'recurring-comment', comment: TEST_FOLDER_COMMENT, sources: recurringReviewIds }]);
      expect(result.kept).toEqual([{ kind: 'add-lesson', text: 'Put tool tests in test/tools/.', sources: recurringReviewIds }]);
      expect(model.callsFor('learner-server-entry')).toEqual([]);
    });

    it('runLearningLoop_proposedServerEntry_loadsThroughTheMemoryStoreOnlyForTheMarkedAgents', async () => {
      const repo = await aMemoryRepo(lessonsFile(2, []));

      await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(onOrders), model: await entryModel() }));

      await git(repo, 'checkout', '--quiet', BRANCH);
      const store = createFileMemoryStore(join(repo, 'memory'));
      const [toolDesign, reviewer] = await Promise.all([store.load('tool-design', 'orders'), store.load('reviewer', 'orders')]);
      expect(toolDesign.server).toEqual([expect.any(String), expect.stringContaining('test/tools/')]);
      expect(reviewer.server.some((entry) => entry.includes('test/tools/'))).toBe(false);
      expect(toolDesign.versions.server).toBe(3);
    });

    it('runLearningLoop_serverWithNoMemoryFolder_createsItsIndex', async () => {
      const repo = await aMemoryRepo(lessonsFile(2, []));
      const traces = ['run-a', 'run-b', 'run-c'].flatMap((runId) => askedOn(runId, 'billing'));

      await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(traces), model: await entryModel() }));

      await git(repo, 'checkout', '--quiet', BRANCH);
      const memory = await createFileMemoryStore(join(repo, 'memory')).load('tool-design', 'billing');
      expect(memory.server).toEqual([expect.stringContaining('test/tools/')]);
      expect(memory.versions.server).toBe(1);
    });

    it.each([
      ['an agent that has no memory', 'orders', { agents: ['tool-design', 'orchestrator'] }, 'it names agents that have no memory: orchestrator'],
      ['fewer work items than a pattern needs', 'orders', { sources: recurringReviewIds.slice(0, 2) }, 'it cites 2 work items on orders, not 3'],
      ['a trace no pattern holds', 'orders', { sources: [...recurringReviewIds, '0000000000000000'] }, 'it cites traces no pattern holds: 0000000000000000'],
      ['a server name with a path separator', 'orders/../billing', {}, 'server name "orders/../billing" is not one folder name'],
    ] as const)('runLearningLoop_serverEntryWith %s_dropsIt', async (_, server, overrides, reason) => {
      const repo = await aMemoryRepo(lessonsFile(2, []));
      const [entry] = ((await loadAgentLlmFixture('learner-server-entry')) as { entries: Record<string, unknown>[] }).entries;
      const model = createFakeModel({ 'learner-server-entry': { entries: [{ ...entry, ...overrides }] } });
      const traces = ['run-a', 'run-b', 'run-c'].flatMap((runId) => askedOn(runId, server));

      const result = await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(traces), model }));

      expect(result.kept).toEqual([]);
      expect(result.dropped).toEqual([{ proposal: expect.objectContaining({ kind: 'add-server-entry' }), reason }]);
      expect(result.pullRequest).toBeUndefined();
    });
  });

  describe('worked examples', () => {
    const merged = (runId: string, commit: string, ts?: string) => tracesOf({ run: runId, lessons: 2, outcome: 'merged', commit, server: 'orders', ...(ts === undefined ? {} : { ts }) });

    it('runLearningLoop_commitMergedWithNoComments_proposesItAsTheExampleForItsAnalyserInItsOwnFile', async () => {
      const server = await aServerRepo();
      const sha = await server.commit('notes.md', 'Describe the status values.\n');
      const repo = await aMemoryRepo(lessonsFile(2, []));
      const github = createFakeGitHub();

      const result = await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(merged('run-m', sha)), github, examples: { serverRepos: new Map([['orders', server.path]]), rules } }));

      const sources = [traceId('run-m', 'outcome')];
      expect(result.kept).toEqual([{ kind: 'add-example', analyser: 'tool-schema', workItem: traceId('run-m', 'work-item'), title: 'fix(list_orders): tool-schema', body: expect.stringContaining('+Describe the status values.'), sources }]);
      const example = await branchExample(repo);
      expect(example).toEqual(expect.objectContaining({ version: 3, analyser: 'tool-schema', sources, description: 'fix(list_orders): tool-schema' }));
      expect(example.body).toContain('- list_orders.status takes any string (finding-0001)');
      expect((await git(repo, 'diff', '--name-only', 'main', BRANCH)).split('\n')).toEqual([`memory/${EXAMPLE_FILE}`]);
      expect(github.pullRequests[0]?.body).toMatch(/comes from a customer's repo/);
    });

    it.each([
      ['changes requested in review', { reviews: [{ verdict: 'changes-requested', comments: ['Name the statuses.'] }, { verdict: 'approved', comments: ['Fixed.'] }] }],
      ['a comment from people', { outcome: 'changes-requested', peopleSaid: ['Why this file?'] }],
      ['a closed PR', { outcome: 'closed' }],
    ] as const)('runLearningLoop_commitWith %s_proposesNoExample', async (_, overrides) => {
      const server = await aServerRepo();
      const commit = await server.commit('notes.md', 'Describe the status values.\n');
      const repo = await aMemoryRepo(lessonsFile(2, []));

      const traces = tracesOf({ run: 'run-m', lessons: 2, outcome: 'merged', commit, server: 'orders', ...overrides });
      const result = await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(traces), examples: { serverRepos: new Map([['orders', server.path]]), rules } }));

      expect(result.kept).toEqual([]);
      expect(result.pullRequest).toBeUndefined();
    });

    it('runLearningLoop_diffOver200Lines_proposesNoExample', async () => {
      const server = await aServerRepo();
      const sha = await server.commit('notes.md', Array.from({ length: 200 }, (_, i) => `line ${i}\n`).join(''));
      const repo = await aMemoryRepo(lessonsFile(2, []));

      const result = await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(merged('run-m', sha)), examples: { serverRepos: new Map([['orders', server.path]]), rules } }));

      expect(result.kept).toEqual([]);
    });

    it('runLearningLoop_diffHoldingAFakeKey_redactsItInTheExample', async () => {
      const server = await aServerRepo();
      const sha = await server.commit('src/key.ts', `export const apiKey = '${FAKE_KEY}';\n`);
      const repo = await aMemoryRepo(lessonsFile(2, []));

      await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(merged('run-m', sha)), examples: { serverRepos: new Map([['orders', server.path]]), rules } }));

      const { body } = await branchExample(repo);
      expect(body).toContain('+export const apiKey =');
      expect(body).toContain('(23 characters)');
      expect(body).not.toContain(FAKE_KEY);
    });

    it('runLearningLoop_twoCandidates_proposesOnlyTheNewest', async () => {
      const server = await aServerRepo();
      const older = await server.commit('notes.md', 'Older.\n');
      const newer = await server.commit('notes.md', 'Newer.\n');
      const repo = await aMemoryRepo(lessonsFile(2, []));
      const traces = [...merged('run-new', newer, '2026-11-02T00:00:00.000Z'), ...merged('run-old', older, '2026-11-01T00:00:00.000Z')];

      const result = await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(traces), examples: { serverRepos: new Map([['orders', server.path]]), rules } }));

      expect(result.kept).toEqual([expect.objectContaining({ kind: 'add-example', workItem: traceId('run-new', 'work-item') })]);
    });

    it('runLearningLoop_exampleAlreadyFromThatWorkItem_proposesNoExample', async () => {
      const server = await aServerRepo();
      const sha = await server.commit('notes.md', 'Describe the status values.\n');
      const current = renderExampleFile({ name: 'tool-design example for tool-schema', version: 1, description: 'fix(list_orders): tool-schema', analyser: 'tool-schema', sources: [traceId('run-m', 'outcome')] }, 'The same example.\n');
      const repo = await createMemoryRepoFixture({ [LESSONS_FILE]: lessonsFile(2, []), [EXAMPLE_FILE]: current });
      cleanups.push(repo.cleanup);

      const result = await runLearningLoop('tool-design', depsFor(repo.path, { traces: await tracesFrom(merged('run-m', sha)), examples: { serverRepos: new Map([['orders', server.path]]), rules } }));

      expect(result.kept).toEqual([]);
    });

    it('runLearningLoop_exampleThatFailsAFixture_dropsIt', async () => {
      const server = await aServerRepo();
      const sha = await server.commit('notes.md', 'Describe the status values.\n');
      const repo = await aMemoryRepo(lessonsFile(2, []));
      const check: FixtureCheck = async (memory) => {
        const { example = '' } = await memory.load('tool-design', 'orders', 'tool-schema');
        return [{ fixture: 'loose-schema', passed: !example.includes('Describe the status values'), reviewRounds: 1 }];
      };

      const result = await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(merged('run-m', sha)), check, examples: { serverRepos: new Map([['orders', server.path]]), rules } }));

      expect(result.kept).toEqual([]);
      expect(result.dropped).toEqual([{ proposal: expect.objectContaining({ kind: 'add-example' }), reason: 'fixture loose-schema fails with it' }]);
    });

    it('runLearningLoop_commitTheServerCheckoutLacks_dropsTheExampleWithTheReason', async () => {
      const server = await aServerRepo();
      const repo = await aMemoryRepo(lessonsFile(2, []));
      const missing = '0123456789abcdef0123456789abcdef01234567';

      const result = await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(merged('run-m', missing)), examples: { serverRepos: new Map([['orders', server.path]]), rules } }));

      expect(result.kept).toEqual([]);
      expect(result.dropped).toEqual([{ proposal: expect.objectContaining({ kind: 'add-example', analyser: 'tool-schema', workItem: traceId('run-m', 'work-item') }), reason: `commit ${missing} is not in the checkout of orders` }]);
      expect(result.pullRequest).toBeUndefined();
    });

    it('runLearningLoop_workItemOnAServerWithNoCheckout_dropsTheExampleWithTheReason', async () => {
      const server = await aServerRepo();
      const sha = await server.commit('notes.md', 'Describe the status values.\n');
      const repo = await aMemoryRepo(lessonsFile(2, []));

      const result = await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(merged('run-m', sha)), examples: { serverRepos: new Map([['billing', server.path]]), rules } }));

      expect(result.kept).toEqual([]);
      expect(result.dropped).toEqual([{ proposal: expect.objectContaining({ kind: 'add-example' }), reason: 'no checkout of orders was given' }]);
    });

    it('runLearningLoop_noServerRepo_proposesNoExample', async () => {
      const server = await aServerRepo();
      const sha = await server.commit('notes.md', 'Describe the status values.\n');
      const repo = await aMemoryRepo(lessonsFile(2, []));

      expect((await runLearningLoop('tool-design', depsFor(repo, { traces: await tracesFrom(merged('run-m', sha)) }))).kept).toEqual([]);
    });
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
