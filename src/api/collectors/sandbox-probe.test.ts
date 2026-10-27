import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { createFakeApi, FAKE_PROBE_KEY, type FakeApiOptions } from '../../../test/fake-api.js';
import { loadApiFixture, loadSourceConfigFixture } from '../../../test/fixtures.js';
import { type ApiSourceConfig, type ApiSpec, type CollectorDeps, loadSpec, type ProbeObservation } from '../index.js';
import { createSandboxProbeCollector } from './sandbox-probe.js';

const COLLECTED_AT = '2026-10-27T09:00:00.000Z';
const SANDBOX = 'https://sandbox.orders.example.test/v1';
const PROBE_KEYS = new Map([
  ['ORDERS_SANDBOX_PROBE_KEY', FAKE_PROBE_KEY],
  ['ORDERS_PROBE_KEY', 'fake-production-probe-key'],
]);

const ORDER_SHAPE = {
  type: 'object',
  properties: { customer: { type: 'string' }, orderId: { type: 'string' }, status: { type: 'string' }, totalCents: { type: 'integer' } },
};

const deps = (fetch: typeof globalThis.fetch, spec: ApiSpec | undefined, probeKeys = PROBE_KEYS): CollectorDeps => ({
  clock: () => new Date(COLLECTED_AT),
  fetch,
  probeKeys,
  observations: [],
  ...(spec === undefined ? {} : { spec }),
});

async function probe(fixture: string, { options, config }: { options?: FakeApiOptions; config?: ApiSourceConfig } = {}) {
  const api = await createFakeApi(fixture, options);
  const spec = await loadSpec(await loadApiFixture(fixture));
  const result = await createSandboxProbeCollector().collect(config ?? (await loadSourceConfigFixture('v1')), deps(api.fetch, spec));
  return { api, ...result, probes: result.observations as ProbeObservation[] };
}

const specWith = (parameters: unknown[]) =>
  loadSpec(
    stringify({
      openapi: '3.1.0',
      info: { title: 'Orders API', version: '1.0.0' },
      servers: [{ url: SANDBOX }],
      paths: { '/orders': { get: { operationId: 'listOrders', parameters, responses: { '200': { description: 'OK' } } } } },
    }),
  );

const recordingFetch = (urls: string[]): typeof fetch => (input) => {
  urls.push(new Request(input).url);
  return Promise.resolve(new Response(null, { status: 200 }));
};

describe('createSandboxProbeCollector', () => {
  it('appliesTo_sandboxSet_returnsTrue', async () => {
    expect(createSandboxProbeCollector().appliesTo(await loadSourceConfigFixture('v1'))).toBe(true);
  });

  it('appliesTo_noSandbox_returnsFalse', () => {
    expect(createSandboxProbeCollector().appliesTo({ probeTag: 'self-maintaining-mcp' })).toBe(false);
  });

  it('collect_v1_recordsOneObservationPerOperationWithTheDeleteLast', async () => {
    const { probes, skipped } = await probe('v1');

    expect(probes.map((p) => [p.operation, p.status])).toEqual([
      ['listOrders', 200],
      ['getOrder', 200],
      ['createRefund', 201],
      ['deleteOrder', 200],
    ]);
    expect(skipped).toEqual([]);
  });

  it('collect_v1_recordsShapeAndHeadersOnly', async () => {
    const { probes } = await probe('v1');

    expect(probes.find((p) => p.operation === 'getOrder')).toEqual({
      kind: 'probe',
      collector: 'sandbox-probe',
      collectedAt: COLLECTED_AT,
      operation: 'getOrder',
      status: 200,
      durationMs: 0,
      headers: { contentType: 'application/json', etag: expect.stringMatching(/^"[0-9a-f]{16}"$/) },
      shape: ORDER_SHAPE,
    });
  });

  it('collect_v1_sendsProbeKeyAndProbeTagOnEveryRequest', async () => {
    const { api } = await probe('v1');

    expect(api.requests.map((r) => [r.headers.get('x-api-key'), r.headers.get('x-probe')])).toEqual(
      Array.from({ length: 4 }, () => [FAKE_PROBE_KEY, 'self-maintaining-mcp']),
    );
  });

  it('collect_v1_buildsRequestsFromSpecExamples', async () => {
    const { api } = await probe('v1');
    const [list, get, refund, del] = api.requests;

    expect([list, get, refund, del].map((r) => `${r?.method} ${r?.url}`)).toEqual([
      `GET ${SANDBOX}/orders?status=open&limit=2&cursor=2`,
      `GET ${SANDBOX}/orders/ord_1001`,
      `POST ${SANDBOX}/orders/ord_1001/refunds`,
      `DELETE ${SANDBOX}/orders/ord_1001`,
    ]);
    expect(refund?.headers.get('content-type')).toBe('application/json');
    expect(await refund?.json()).toEqual({ amountCents: 500 });
  });

  it('collect_v1Drifted_getOrderShapeLacksCustomer', async () => {
    const { probes } = await probe('v1-drifted');

    expect(probes.find((p) => p.operation === 'getOrder')?.shape).toEqual({
      type: 'object',
      properties: { orderId: { type: 'string' }, status: { type: 'string' }, totalCents: { type: 'integer' } },
    });
  });

  it('collect_maxCallsPerRun2_sendsTwoRequestsAndReportsTheRestOverBudget', async () => {
    const config = await loadSourceConfigFixture('v1');
    const sandbox = { ...(config.sandbox as NonNullable<ApiSourceConfig['sandbox']>), maxCallsPerRun: 2 };

    const { api, probes, skipped } = await probe('v1', { config: { ...config, sandbox } });

    expect(api.requests).toHaveLength(2);
    expect(probes.map((p) => p.operation)).toEqual(['listOrders', 'getOrder']);
    expect(skipped).toEqual([
      { reason: 'over budget', subject: 'createRefund' },
      { reason: 'over budget', subject: 'deleteOrder' },
    ]);
  });

  it('collect_missingProbeKey_sendsNothingAndNamesNoKey', async () => {
    const api = await createFakeApi('v1');
    const spec = await loadSpec(await loadApiFixture('v1'));
    const keys = new Map([['ORDERS_PROBE_KEY', 'fake-production-probe-key']]);

    const error = await createSandboxProbeCollector()
      .collect(await loadSourceConfigFixture('v1'), deps(api.fetch, spec, keys))
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('ORDERS_SANDBOX_PROBE_KEY');
    expect((error as Error).message).not.toContain('fake-production-probe-key');
    expect(api.requests).toEqual([]);
  });

  it('collect_noSpec_rejectsWithoutRequests', async () => {
    const api = await createFakeApi('v1');

    await expect(createSandboxProbeCollector().collect(await loadSourceConfigFixture('v1'), deps(api.fetch, undefined))).rejects.toThrow(/spec/);
    expect(api.requests).toEqual([]);
  });

  it('collect_networkError_recordsStatus0WithNoShapeAndCarriesOn', async () => {
    const { probes } = await probe('v1', { options: { failWith: { getOrder: 'network-error' } } });

    expect(probes.find((p) => p.operation === 'getOrder')).toMatchObject({ status: 0, headers: {} });
    expect(probes.find((p) => p.operation === 'getOrder')).not.toHaveProperty('shape');
    expect(probes).toHaveLength(4);
  });

  it('collect_serverError_recordsStatusWithNoShape', async () => {
    const { probes } = await probe('v1', { options: { failWith: { listOrders: 'server-error' } } });

    expect(probes[0]).toMatchObject({ operation: 'listOrders', status: 500, headers: {} });
    expect(probes[0]).not.toHaveProperty('shape');
  });

  it('collect_deprecatedOperation_recordsDeprecationAndSunset', async () => {
    const sunset = { getOrder: { deprecatedAt: new Date('2026-10-01T00:00:00Z'), sunsetAt: new Date('2026-11-14T00:00:00Z') } };

    const { probes } = await probe('v1', { options: { sunset } });

    expect(probes.find((p) => p.operation === 'getOrder')?.headers).toEqual({
      contentType: 'application/json',
      deprecation: '@1790812800',
      etag: expect.stringMatching(/^"[0-9a-f]{16}"$/),
      sunset: 'Sat, 14 Nov 2026 00:00:00 GMT',
    });
  });

  it('collect_anyRun_keepsNoProbeKeyOrResponseValue', async () => {
    const { observations } = await probe('v1');
    const log = JSON.stringify(observations);

    expect([FAKE_PROBE_KEY, 'ord_1001', 'Fake Customer A', '4999'].filter((value) => log.includes(value))).toEqual([]);
  });

  it('collect_requiredParameterWithNoValue_skipsOperationAsNoExample', async () => {
    const urls: string[] = [];
    const spec = await specWith([{ name: 'region', in: 'query', required: true, schema: { type: 'string' } }]);

    const { observations, skipped } = await createSandboxProbeCollector().collect(await loadSourceConfigFixture('v1'), deps(recordingFetch(urls), spec));

    expect([observations, urls]).toEqual([[], []]);
    expect(skipped).toEqual([{ reason: 'no example', subject: 'listOrders' }]);
  });

  it('collect_optionalParameterWithNoValue_leavesItOut', async () => {
    const urls: string[] = [];
    const spec = await specWith([{ name: 'region', in: 'query', schema: { type: 'string' } }]);

    await createSandboxProbeCollector().collect(await loadSourceConfigFixture('v1'), deps(recordingFetch(urls), spec));

    expect(urls).toEqual([`${SANDBOX}/orders`]);
  });

  it.each([
    ['examples', { examples: { first: { value: 'eu' }, second: { value: 'us' } }, schema: { type: 'string' } }, 'eu'],
    ['a schema default', { schema: { type: 'string', default: 'us', enum: ['eu', 'us'] } }, 'us'],
    ['a schema enum', { schema: { type: 'string', enum: ['eu', 'us'] } }, 'eu'],
  ])('collect_parameterWith%s_usesThatValue', async (_, parameter, value) => {
    const urls: string[] = [];
    const spec = await specWith([{ name: 'region', in: 'query', required: true, ...parameter }]);

    await createSandboxProbeCollector().collect(await loadSourceConfigFixture('v1'), deps(recordingFetch(urls), spec));

    expect(urls).toEqual([`${SANDBOX}/orders?region=${value}`]);
  });
});
