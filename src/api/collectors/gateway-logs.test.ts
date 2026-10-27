import { describe, expect, it } from 'vitest';
import { loadApiFixture, loadGatewayLogFixture, loadSourceConfigFixture } from '../../../test/fixtures.js';
import { type ApiSourceConfig, type CollectorDeps, loadSpec, type Observation, type TrafficObservation } from '../index.js';
import { createGatewayLogsCollector } from './gateway-logs.js';

const NOW = '2026-10-26T00:00:00.000Z';

async function run(log: string, { observations = [], now = NOW, config }: { observations?: Observation[]; now?: string; config?: ApiSourceConfig } = {}) {
  const deps: CollectorDeps = {
    clock: () => new Date(now),
    fetch: () => Promise.reject(new Error('gateway-logs must not call the network')),
    probeKeys: new Map(),
    observations,
    spec: await loadSpec(await loadApiFixture('v1')),
  };
  const result = await createGatewayLogsCollector({ readLog: () => Promise.resolve(log) }).collect(config ?? (await loadSourceConfigFixture('v1')), deps);
  return { ...result, traffic: result.observations as TrafficObservation[] };
}

const line = (fields: { ts?: string; method?: string; uri?: string; status?: number; ms?: number; probe?: string }) =>
  JSON.stringify({
    timestamp: fields.ts ?? '2026-10-25T09:15:00.000Z',
    client_ip: '203.0.113.10',
    consumer: { username: 'alice' },
    request: { method: fields.method ?? 'GET', uri: fields.uri ?? '/v1/orders/ord_1001', headers: fields.probe === undefined ? {} : { 'x-probe': fields.probe } },
    response: { status: fields.status ?? 200 },
    latencies: { request: fields.ms ?? 100 },
  });

describe('createGatewayLogsCollector', () => {
  it('appliesTo_gatewaySet_returnsTrue', async () => {
    expect(createGatewayLogsCollector({ readLog: () => Promise.resolve('') }).appliesTo(await loadSourceConfigFixture('v1'))).toBe(true);
  });

  it('appliesTo_noGateway_returnsFalse', () => {
    expect(createGatewayLogsCollector({ readLog: () => Promise.resolve('') }).appliesTo({ probeTag: 'self-maintaining-mcp' })).toBe(false);
  });

  it('collect_healthy_recordsOnlyV1OperationsWithOperationSet', async () => {
    const { traffic, skipped } = await run(await loadGatewayLogFixture('healthy'));

    expect(traffic.length).toBeGreaterThan(24);
    expect(traffic.filter((t) => t.operation === undefined)).toEqual([]);
    expect([...new Set(traffic.map((t) => `${t.method} ${t.path} ${t.operation}`))].sort()).toEqual([
      'get /orders listOrders',
      'get /orders/{orderId} getOrder',
      'post /orders/{orderId}/refunds createRefund',
    ]);
    expect(skipped).toEqual([]);
  });

  it('collect_healthy_dropsProbeTraffic', async () => {
    const log = await loadGatewayLogFixture('healthy');
    const lines = log.trim().split('\n');
    const probeLines = lines.filter((l) => l.includes('"x-probe"'));

    const { traffic } = await run(log);

    expect(probeLines.length).toBeGreaterThan(0);
    expect(traffic.reduce((sum, t) => sum + t.count, 0)).toBe(lines.length - probeLines.length);
  });

  it('collect_undocumentedPath_recordsCollapsedPathWithoutOperation', async () => {
    const { traffic } = await run(await loadGatewayLogFixture('undocumented-path'));

    const undocumented = traffic.filter((t) => t.operation === undefined);
    expect([...new Set(undocumented.map((t) => `${t.method} ${t.path} ${t.status}`))]).toEqual(['get /orders/{}/history 200']);
    expect(undocumented).toHaveLength(24);
  });

  it('collect_anyFixture_keepsNoQueryStringIpOrCallerId', async () => {
    const log = JSON.stringify((await run(await loadGatewayLogFixture('undocumented-path'))).traffic);

    expect(['?', 'status=', 'customerEmail', 'fake-a', '203.0.113', '198.51.100', 'alice', 'support-bot', 'ord_100', 'orders-mcp'].filter((v) => log.includes(v))).toEqual([]);
  });

  it('collect_oneHour_groupsByMethodPathAndStatusWithNearestRankP95', async () => {
    const latencies = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 200];
    const log = [
      ...latencies.map((ms) => line({ ms })),
      line({ status: 404, ms: 5 }),
      line({ ts: '2026-10-25T10:00:00.000Z', ms: 7 }),
    ].join('\n');

    const { traffic } = await run(log);

    expect(traffic).toEqual([
      { kind: 'traffic', collector: 'gateway-logs', hour: '2026-10-25T09:00:00.000Z', method: 'get', path: '/orders/{orderId}', operation: 'getOrder', status: 200, count: 20, p95Ms: 190 },
      { kind: 'traffic', collector: 'gateway-logs', hour: '2026-10-25T09:00:00.000Z', method: 'get', path: '/orders/{orderId}', operation: 'getOrder', status: 404, count: 1, p95Ms: 5 },
      { kind: 'traffic', collector: 'gateway-logs', hour: '2026-10-25T10:00:00.000Z', method: 'get', path: '/orders/{orderId}', operation: 'getOrder', status: 200, count: 1, p95Ms: 7 },
    ]);
  });

  it('collect_secondRunOverSameLog_recordsNothing', async () => {
    const log = await loadGatewayLogFixture('healthy');
    const first = await run(log);

    const second = await run(log, { observations: [...first.observations] });

    expect(first.observations.length).toBeGreaterThan(0);
    expect(second.observations).toEqual([]);
  });

  it('collect_hourStillInProgress_isLeftForTheNextRun', async () => {
    const log = [line({ ts: '2026-10-25T09:15:00.000Z' }), line({ ts: '2026-10-25T10:05:00.000Z' })].join('\n');

    const { traffic } = await run(log, { now: '2026-10-25T10:30:00.000Z' });

    expect(traffic.map((t) => t.hour)).toEqual(['2026-10-25T09:00:00.000Z']);
  });

  it.each([
    ['all digits', '/v1/customers/12345/notes', '/customers/{}/notes'],
    ['a UUID', '/v1/customers/3f2c9a1e-8b7d-4c6e-9f0a-1b2c3d4e5f60', '/customers/{}'],
    ['letters mixed with digits', '/v1/customers/cus_8f3k2/notes', '/customers/{}/notes'],
    ['plain words', '/v1/customers/notes', '/customers/notes'],
  ])('collect_unmatchedPathWith%s_collapsesIdLikeSegments', async (_, uri, path) => {
    const { traffic } = await run(line({ uri }));

    expect(traffic.map((t) => [t.path, t.operation])).toEqual([[path, undefined]]);
  });

  it.each([
    ['invalid JSON', '{"timestamp":'],
    ['a missing field', JSON.stringify({ timestamp: '2026-10-25T09:15:00.000Z', request: { method: 'GET' } })],
    ['an unparseable timestamp', line({ ts: 'yesterday' })],
    ['an unknown method', line({ method: 'BREW' })],
    ['a status out of range', line({ status: 700 })],
    ['a negative duration', line({ ms: -1 })],
    ['a path without a leading slash', line({ uri: 'orders' })],
  ])('collect_lineWith%s_skipsItAsUnreadable', async (_, bad) => {
    const { traffic, skipped } = await run([line({}), bad, ''].join('\n'));

    expect(traffic.map((t) => t.count)).toEqual([1]);
    expect(skipped).toEqual([{ reason: 'unreadable', subject: 'line 2' }]);
  });

  it('collect_noProbeFieldConfigured_keepsTaggedLines', async () => {
    const config = await loadSourceConfigFixture('v1');
    const fields = { ts: 'timestamp', method: 'request.method', path: 'request.uri', status: 'response.status', durationMs: 'latencies.request' };

    const { traffic } = await run(line({ probe: 'self-maintaining-mcp' }), { config: { ...config, gateway: { fields } } });

    expect(traffic.map((t) => t.count)).toEqual([1]);
  });

  it('collect_otherProbeTag_keepsTheLine', async () => {
    const { traffic } = await run(line({ probe: 'someone-elses-monitor' }));

    expect(traffic.map((t) => t.count)).toEqual([1]);
  });

  it('collect_noSpec_rejects', async () => {
    const collector = createGatewayLogsCollector({ readLog: () => Promise.resolve(line({})) });
    const deps: CollectorDeps = { clock: () => new Date(NOW), fetch, probeKeys: new Map(), observations: [] };

    await expect(collector.collect(await loadSourceConfigFixture('v1'), deps)).rejects.toThrow(/spec/);
  });
});
