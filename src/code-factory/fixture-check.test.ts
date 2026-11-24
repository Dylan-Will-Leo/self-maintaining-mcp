import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { describe, expect, it } from 'vitest';
import { createFakeModel, type FakeModel, type FakeUsage, inTurn, routeByPrompt } from '../../test/fake-model.js';
import { createRepoFixture, fixtureToolLister, loadAdaptSettingsFixture, loadAgentLlmFixture } from '../../test/fixtures.js';
import { buildWorkItems } from './intake.js';
import { FIXTURE_CASES } from './fixture-cases.js';
import { createFixtureCheck, type FixtureCase, type FixtureCheckDeps, fixtureRepoToolLister } from './fixture-check.js';
import { createFileMemoryStore, type MemoryAgent, type MemoryStore } from './memory-store.js';
import { SPECIALIST_NAMES } from './routing.js';

const run = promisify(execFile);

const ROOT = resolve(import.meta.dirname, '../..');
const TIMEOUT_MS = 240_000;
const REVIEW_MARKER = 'Ask for one more round on every change.';
const CHANGES_REQUESTED = { verdict: 'changes-requested', comments: ['Say which statuses list_orders.status takes in its description.'] };
const ONE_DOLLAR_A_CALL: FakeUsage = { inputTokens: 1_000_000, outputTokens: 0 };

const clock = () => new Date('2026-11-24T09:00:00.000Z');
const settings = await loadAdaptSettingsFixture();
const memory: MemoryStore = createFileMemoryStore(resolve(ROOT, 'memory'));
const [testerWrite, changePatch, roundTwoPatch, approve] = await Promise.all(
  (['tester-write', 'tool-design-change', 'tool-design-change-round-2', 'reviewer-review'] as const).map((name) => loadAgentLlmFixture(name)),
);

const caseFor = (fixture: string): FixtureCase => FIXTURE_CASES.find((c) => c.fixture === fixture) ?? expect.fail(`no fixture case ${fixture}`);
const LOOSE_SCHEMA = caseFor('loose-schema');
const WILDCARD_GRANT = caseFor('wildcard-grant');

const toolDesignModel = (usage?: FakeUsage): FakeModel => createFakeModel({ 'tester-write': testerWrite, 'tool-design-change': changePatch, 'reviewer-review': approve }, usage);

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

const depsWith = (models: Partial<Record<MemoryAgent, BaseChatModel>> = {}, overrides: Partial<FixtureCheckDeps> = {}): FixtureCheckDeps => ({
  root: ROOT,
  models: { ...everyAgent(toolDesignModel()), ...models },
  prices: everyAgent({ input: 1, output: 1 }),
  adapt: { settings, model: createFakeModel() },
  run,
  clock,
  tools: fixtureToolLister,
  ...overrides,
});

// The reviewer loads one more lesson, which the routed fake reviewer answers with a round of changes.
const withReviewerLesson = (store: MemoryStore): MemoryStore => ({
  load: async (agent, server, analyser) => {
    const loaded = await store.load(agent, server, analyser);
    return agent === 'reviewer' ? { ...loaded, lessons: [...loaded.lessons, { id: 'lesson-review00', text: REVIEW_MARKER, sources: ['0000000000000000'], addedIn: 99 }] } : loaded;
  },
});

describe('FIXTURE_CASES', () => {
  it('fixtureCases_eachSpecialist_hasOneCaseWithOneWorkItemRoutedToIt', async () => {
    const routed = await Promise.all(
      FIXTURE_CASES.map(async (c) => buildWorkItems([JSON.parse(await readFile(resolve(ROOT, 'fixtures/reports', c.report), 'utf8'))]).workItems.map((w) => w.specialist)),
    );

    expect(routed.map((specialists) => specialists.length)).toEqual(FIXTURE_CASES.map(() => 1));
    expect(routed.flat().toSorted()).toEqual([...SPECIALIST_NAMES].toSorted());
  });
});

describe('createFixtureCheck', () => {
  it(
    'check_currentMemory_runsOnlyTheSpecialistsOwnCaseAndPassesInOneRound',
    async () => {
      const check = createFixtureCheck('tool-design', [LOOSE_SCHEMA, WILDCARD_GRANT], depsWith());

      expect(await check(memory)).toEqual([{ fixture: 'loose-schema', passed: true, reviewRounds: 1 }]);
    },
    TIMEOUT_MS,
  );

  it.each(['tester', 'reviewer'] as const)(
    'check_%s_runsEveryCase',
    async (agent) => {
      const check = createFixtureCheck(agent, [LOOSE_SCHEMA, WILDCARD_GRANT], depsWith());

      expect((await check(memory)).map((result) => result.fixture)).toEqual(['loose-schema', 'wildcard-grant']);
    },
    TIMEOUT_MS,
  );

  it(
    'check_memoryMakingTheReviewerRequestChanges_raisesReviewRounds',
    async () => {
      const reviewer = routeByPrompt(REVIEW_MARKER, createFakeModel({ 'reviewer-review': inTurn(CHANGES_REQUESTED, approve) }), createFakeModel({ 'reviewer-review': approve }));
      const toolDesign = routeByPrompt(CHANGES_REQUESTED.comments[0] ?? '', createFakeModel({ 'tool-design-change': roundTwoPatch }), createFakeModel({ 'tool-design-change': changePatch }));
      const check = createFixtureCheck('tool-design', [LOOSE_SCHEMA], depsWith({ reviewer, 'tool-design': toolDesign }));

      expect(await check(withReviewerLesson(memory))).toEqual([{ fixture: 'loose-schema', passed: true, reviewRounds: 2 }]);
    },
    TIMEOUT_MS,
  );

  // The case's three calls cost US$1 each. A budget of US$2 stops the reviewer's call.
  it.each([
    ['Spent', 2, false],
    ['Enough', 3, true],
  ] as const)(
    'check_budget%s_failsOnlyWhenTheCaseRunsOutOfBudget',
    async (_, maxCostUsd, passed) => {
      const check = createFixtureCheck('tool-design', [LOOSE_SCHEMA, WILDCARD_GRANT], depsWith(everyAgent(toolDesignModel(ONE_DOLLAR_A_CALL)), { maxCostUsd }));

      expect(await check(memory)).toEqual([{ fixture: 'loose-schema', passed, reviewRounds: passed ? 1 : 0 }]);
    },
    TIMEOUT_MS,
  );

  it('check_noCaseForTheAgent_returnsNoResultsAndRunsNothing', async () => {
    const check = createFixtureCheck('api-coverage', [LOOSE_SCHEMA], depsWith({}, { run: () => Promise.reject(new Error('nothing should run')) }));

    expect(await check(memory)).toEqual([]);
  });
});

describe('fixtureRepoToolLister', () => {
  it(
    'listTools_fixtureRepo_matchesFixtureToolLister',
    async () => {
      const repo = await createRepoFixture({ mcp: 'loose-schema', config: 'healthy' });
      try {
        const lister = fixtureRepoToolLister(ROOT, settings.analysers['secret-exposure']);

        expect(await lister.listTools(repo.path)).toEqual(await fixtureToolLister.listTools(repo.path));
      } finally {
        await repo.cleanup();
      }
    },
    30_000,
  );
});
