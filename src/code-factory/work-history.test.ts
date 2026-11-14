import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeEmbeddings } from '../../test/fake-embeddings.js';
import { loadAdaptSettingsFixture } from '../../test/fixtures.js';
import { createTracer, type TraceStep } from './trace.js';
import { createSqliteWorkHistory, type PastWorkItem } from './work-history.js';

const rules = (await loadAdaptSettingsFixture()).analysers['secret-exposure'];
const clock = () => new Date('2026-11-14T09:00:00.000Z');
const FAKE_KEY = 'fake-key-do-not-use-0000';

const aStep = (overrides: Partial<TraceStep> = {}): TraceStep => ({ workItem: 'wi-1', agent: 'tool-design', step: 'change', versions: { skill: 1, lessons: 1, prompt: 3 }, toolCalls: [], result: 'passed', ...overrides });

const aPastWorkItem = (overrides: Partial<PastWorkItem> = {}): PastWorkItem => ({
  run: 'run-1',
  workItem: 'wi-1',
  specialist: 'tool-design',
  analysers: ['tool-schema'],
  target: { kind: 'tool', name: 'list_orders' },
  summary: 'tool-schema on tool list_orders: list_orders.status has no description and no enum.',
  status: 'committed',
  diffSummary: 'src/server.ts +2 -1',
  reviewRounds: 1,
  ...overrides,
});

describe('createSqliteWorkHistory', () => {
  const dirs: string[] = [];

  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  const aDatabase = async (): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), 'history-'));
    dirs.push(dir);
    return join(dir, 'history.sqlite');
  };

  it('write_traces_readsThemBackInOrder', async () => {
    const history = createSqliteWorkHistory({ path: ':memory:', embedder: createFakeEmbeddings(), rules });
    const trace = createTracer({ run: 'run-1', sink: history, clock, rules });

    const written = [await trace(aStep()), await trace(aStep({ agent: 'reviewer', step: 'review', result: 'changes-requested', comments: ['Describe status.'] }))];

    expect(await history.readTraces()).toEqual(written);
  });

  it('write_sameTraceIdAgain_keepsOneCopy', async () => {
    const history = createSqliteWorkHistory({ path: ':memory:', embedder: createFakeEmbeddings(), rules });
    const trace = createTracer({ run: 'run-1', sink: history, clock, rules });

    await trace(aStep(), 'outcome:abc');
    await trace(aStep(), 'outcome:abc');

    expect(await history.readTraces()).toHaveLength(1);
  });

  it('findSimilar_pastWorkItems_returnsTheMostSimilarForTheSameAnalyserOnly', async () => {
    const history = createSqliteWorkHistory({ path: ':memory:', embedder: createFakeEmbeddings(), rules });
    await history.recordWorkItem(aPastWorkItem({ workItem: 'status-enum', summary: 'tool-schema on tool list_orders: list_orders.status has no description and no enum.' }));
    await history.recordWorkItem(aPastWorkItem({ workItem: 'read-only', summary: 'tool-schema on tool get_order: get_order has no readOnlyHint.' }));
    await history.recordWorkItem(aPastWorkItem({ workItem: 'naming', analysers: ['tool-naming'], summary: 'tool-naming on tool list_orders: list_orders.status has no description and no enum.' }));

    const similar = await history.findSimilar({ analyser: 'tool-schema', text: 'tool-schema on tool search_orders: search_orders.status has no description and no enum.' });

    expect(similar.map((s) => s.workItem)).toEqual(['status-enum', 'read-only']);
    expect(similar[0]).toEqual({ ...aPastWorkItem({ workItem: 'status-enum' }), similarity: expect.any(Number) });
    expect(similar[0]?.similarity).toBeGreaterThan(similar[1]?.similarity ?? 1);
  });

  it('findSimilar_manyPastWorkItems_returnsThreeByDefault', async () => {
    const history = createSqliteWorkHistory({ path: ':memory:', embedder: createFakeEmbeddings(), rules });
    for (const workItem of ['a', 'b', 'c', 'd', 'e']) await history.recordWorkItem(aPastWorkItem({ workItem }));

    expect(await history.findSimilar({ analyser: 'tool-schema', text: 'list_orders status' })).toHaveLength(3);
  });

  it('write_outcomeTrace_addsThePullRequestOutcomeToTheWorkItem', async () => {
    const history = createSqliteWorkHistory({ path: ':memory:', embedder: createFakeEmbeddings(), rules });
    await history.recordWorkItem(aPastWorkItem());
    const trace = createTracer({ run: 'run-1', sink: history, clock, rules });

    await trace({ workItem: 'wi-1', agent: 'orchestrator', step: 'outcome', versions: {}, toolCalls: [], commit: 'abc', outcome: { pr: 'merged', comments: [] } }, 'outcome:abc');

    expect((await history.findSimilar({ analyser: 'tool-schema', text: 'list_orders' }))[0]?.pr).toBe('merged');
  });

  it('createSqliteWorkHistory_reopenedFile_keepsEverything', async () => {
    const path = await aDatabase();
    const first = createSqliteWorkHistory({ path, embedder: createFakeEmbeddings(), rules });
    await first.recordWorkItem(aPastWorkItem());
    await createTracer({ run: 'run-1', sink: first, clock, rules })(aStep());
    first.close();

    const second = createSqliteWorkHistory({ path, embedder: createFakeEmbeddings(), rules });

    expect({ traces: (await second.readTraces()).length, similar: (await second.findSimilar({ analyser: 'tool-schema', text: 'list_orders' })).length }).toEqual({ traces: 1, similar: 1 });
    second.close();
  });

  it('recordWorkItem_summaryQuotingASecret_storesAndEmbedsNoPartOfIt', async () => {
    const path = await aDatabase();
    const embedder = createFakeEmbeddings();
    const history = createSqliteWorkHistory({ path, embedder, rules });

    await history.recordWorkItem(aPastWorkItem({ summary: `secret-exposure on file src/server.ts: const PAYMENTS_KEY = '${FAKE_KEY}';`, diffSummary: 'src/server.ts +6 -1' }));
    history.close();

    const slices = Array.from({ length: FAKE_KEY.length - 7 }, (_, i) => FAKE_KEY.slice(i, i + 8));
    const stored = (await readFile(path)).toString('latin1');
    expect(slices.filter((slice) => stored.includes(slice) || embedder.texts.some((text) => text.includes(slice)))).toEqual([]);
  });
});
