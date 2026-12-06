import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeEmbeddings } from '../../test/fake-embeddings.js';
import { loadAdaptSettingsFixture, loadMcpSourceFixture } from '../../test/fixtures.js';
import { createJsonlTraceSink, createMemoryTraceSink, createTracer, hashArgs, parseTraceLog, summarizeDiff, type Trace, TraceSchema, type TraceStep } from './trace.js';
import { createSqliteWorkHistory } from './work-history.js';

const RUN = 'a1b2c3d4e5f60718';
const LEAKED_SECRET = 'fake-key-do-not-use-0000';
const clock = () => new Date('2026-10-01T09:30:00.000Z');
const { analysers } = await loadAdaptSettingsFixture();
const rules = analysers['secret-exposure'];

const PATCH = [
  'diff --git a/src/server.ts b/src/server.ts',
  '--- a/src/server.ts',
  '+++ b/src/server.ts',
  '@@ -1,2 +1,3 @@',
  " const status = z.string();",
  "-server.tool('list_orders', {});",
  "+server.tool('list_orders', { status });",
  "+// only open, shipped or refunded",
  'diff --git a/test/list-orders.test.ts b/test/list-orders.test.ts',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/test/list-orders.test.ts',
  '@@ -0,0 +1,2 @@',
  "+it('rejects an unknown status', () => {});",
  '+',
  '',
].join('\n');

const aStep = (overrides: Partial<TraceStep> = {}): TraceStep => ({
  workItem: 'w1',
  agent: 'tool-design',
  step: 'change',
  versions: { skill: 1, analyserSkills: { 'tool-schema': 2 }, lessons: 1, prompt: 2 },
  toolCalls: [{ tool: 'apply_patch', argsHash: hashArgs({ patch: PATCH }), ok: true }],
  diffSummary: summarizeDiff(PATCH),
  result: 'passed',
  ...overrides,
});

describe('createTracer', () => {
  it('createTracer_withAServer_writesItOnEveryTrace', async () => {
    const sink = createMemoryTraceSink();
    const trace = createTracer({ run: RUN, server: 'orders', sink, clock, rules });

    await trace(aStep());
    await trace(aStep());

    expect(sink.traces.map((written) => written.server)).toEqual(['orders', 'orders']);
  });

  it('createTracer_twoSteps_writesEachWithTheRunTheClockAndItsOwnId', async () => {
    const sink = createMemoryTraceSink();
    const trace = createTracer({ run: RUN, sink, clock, rules });

    await trace(aStep());
    await trace(aStep());

    const [first, second] = sink.traces;
    expect(sink.traces.map(({ run, ts }) => ({ run, ts }))).toEqual([
      { run: RUN, ts: '2026-10-01T09:30:00.000Z' },
      { run: RUN, ts: '2026-10-01T09:30:00.000Z' },
    ]);
    expect(first?.id).not.toBe(second?.id);
  });

  it('createTracer_leakedSecretInAComment_redactsItBeforeWriting', async () => {
    const [source] = await loadMcpSourceFixture('leaked-secret');
    const secretLine = source?.content.split('\n').find((line) => line.includes(LEAKED_SECRET)) ?? expect.fail('leaked-secret has no secret line');
    const sink = createMemoryTraceSink();

    await createTracer({ run: RUN, sink, clock, rules })({
      workItem: 'w1',
      agent: 'orchestrator',
      step: 'outcome',
      commit: 'c1',
      versions: {},
      toolCalls: [],
      outcome: { pr: 'changes-requested', comments: [{ path: 'src/server.ts', body: `Move this to config: ${secretLine}` }] },
    });

    expect(JSON.stringify(sink.traces)).not.toContain(LEAKED_SECRET);
    expect(sink.traces[0]?.outcome?.comments[0]?.body).toContain('PAYMENTS_KEY');
  });

  it('createTracer_neitherResultNorOutcome_throws', async () => {
    const noResult = { ...aStep(), result: undefined };

    await expect(createTracer({ run: RUN, sink: createMemoryTraceSink(), clock, rules })(noResult)).rejects.toThrow('result');
  });
});

describe('summarizeDiff', () => {
  it('summarizeDiff_patch_listsEachFileWithLineCountsAndNoContents', () => {
    const summary = summarizeDiff(PATCH);

    expect(summary).toBe('src/server.ts +2 -1, test/list-orders.test.ts +2 -0');
  });

  it('summarizeDiff_emptyDiff_saysNoChanges', () => {
    expect(summarizeDiff('')).toBe('no changes');
  });
});

describe('hashArgs', () => {
  it('hashArgs_sameArgsInAnyKeyOrder_givesTheSameSha256', () => {
    expect(hashArgs({ a: 1, b: 'x' })).toBe(hashArgs({ b: 'x', a: 1 }));
    expect(hashArgs({ a: 1 })).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('createJsonlTraceSink', () => {
  let dir: string | undefined;

  afterEach(async () => {
    if (dir !== undefined) await rm(dir, { recursive: true, force: true });
  });

  it('createJsonlTraceSink_twoTraces_appendsOneValidTracePerLine', async () => {
    dir = await mkdtemp(join(tmpdir(), 'traces-'));
    const path = join(dir, 'traces.jsonl');
    const trace = createTracer({ run: RUN, sink: createJsonlTraceSink(path), clock, rules });

    const written: Trace[] = [await trace(aStep()), await trace(aStep({ agent: 'reviewer', step: 'review', result: 'approved' }))];

    const lines = (await readFile(path, 'utf8')).trimEnd().split('\n');
    expect(lines.map((line) => TraceSchema.parse(JSON.parse(line)))).toEqual(written);
  });
});

describe('parseTraceLog', () => {
  it('parseTraceLog_jsonlWithABlankLine_returnsEveryTrace', async () => {
    const sink = createMemoryTraceSink();
    const trace = createTracer({ run: RUN, sink, clock, rules });
    await trace(aStep());
    await trace(aStep({ agent: 'reviewer', step: 'review', result: 'changes-requested', comments: ['Describe every parameter.'] }));

    expect(parseTraceLog(`${sink.traces.map((t) => JSON.stringify(t)).join('\n')}\n\n`)).toEqual(sink.traces);
  });

  it('parseTraceLog_invalidLine_throwsNamingTheLine', () => {
    expect(() => parseTraceLog('{"id":"nope"}\n')).toThrow(/line 1/);
  });
});

describe('trace sinks', () => {
  let dir: string | undefined;

  afterEach(async () => {
    if (dir !== undefined) await rm(dir, { recursive: true, force: true });
  });

  // Each sink writes traces, and its own reader gives them back unchanged.
  const SINKS = {
    jsonl: async () => {
      dir = await mkdtemp(join(tmpdir(), 'traces-'));
      const path = join(dir, 'traces.jsonl');
      return { sink: createJsonlTraceSink(path), read: async () => parseTraceLog(await readFile(path, 'utf8')) };
    },
    database: () => {
      const history = createSqliteWorkHistory({ path: ':memory:', embedder: createFakeEmbeddings(), rules });
      return Promise.resolve({ sink: history, read: history.readTraces });
    },
  };

  it.each(Object.entries(SINKS))('write_%sSink_readsBackEveryTraceUnchanged', async (_, open) => {
    const { sink, read } = await open();
    const trace = createTracer({ run: RUN, sink, clock, rules });

    const written = [await trace(aStep()), await trace(aStep({ agent: 'reviewer', step: 'review', result: 'changes-requested', comments: ['Describe status.'] }))];

    expect(await read()).toEqual(written);
  });
});
