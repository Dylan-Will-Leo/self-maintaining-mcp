import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createJsonlObservationSink,
  createMemoryObservationSink,
  InvalidApiInput,
  type Observation,
  parseObservationLog,
} from './index.js';

const observations: readonly Observation[] = [
  {
    kind: 'spec',
    collector: 'spec-source',
    collectedAt: '2026-10-26T09:00:00.000Z',
    origin: 'url',
    ref: '"etag-1"',
    spec: 'openapi: 3.1.0\ninfo:\n  title: Orders\n',
  },
  {
    kind: 'probe',
    collector: 'production-probe',
    collectedAt: '2026-10-26T09:05:00.000Z',
    operation: 'listOrders',
    status: 200,
    durationMs: 140,
    headers: { contentType: 'application/json' },
    shape: { type: 'object', properties: { orders: { type: 'array', items: { type: 'object', properties: {} } } } },
  },
  {
    kind: 'traffic',
    collector: 'gateway-logs',
    hour: '2026-10-26T08:00:00.000Z',
    method: 'get',
    path: '/orders/{}/history',
    status: 200,
    count: 3,
    p95Ms: 95,
  },
];

describe('parseObservationLog', () => {
  it('parseObservationLog_emptyText_returnsNoObservations', () => {
    expect(parseObservationLog('')).toEqual([]);
  });

  it('parseObservationLog_crlfLineEndings_returnsObservations', () => {
    const text = observations.map((o) => JSON.stringify(o)).join('\r\n');

    expect(parseObservationLog(text)).toEqual(observations);
  });

  it.each([
    ['a schema violation', JSON.stringify({ ...observations[2], count: 0 })],
    ['malformed JSON', '{"kind":'],
  ])('parseObservationLog_%s_throwsWithLineNumber', (_, bad) => {
    const text = [JSON.stringify(observations[0]), bad].join('\n');

    expect(() => parseObservationLog(text)).toThrow(InvalidApiInput);
    expect(() => parseObservationLog(text)).toThrow(/line 2\b/);
  });
});

describe('createMemoryObservationSink', () => {
  it('write_eachObservation_keepsThemInOrder', async () => {
    const sink = createMemoryObservationSink();

    for (const observation of observations) await sink.write(observation);

    expect(sink.observations).toEqual(observations);
  });
});

describe('createJsonlObservationSink', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'observation-log-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('write_eachKind_roundTripsThroughParseObservationLog', async () => {
    const path = join(dir, 'observations.jsonl');
    const sink = createJsonlObservationSink(path);

    for (const observation of observations) await sink.write(observation);

    expect(parseObservationLog(await readFile(path, 'utf8'))).toEqual(observations);
  });
});
