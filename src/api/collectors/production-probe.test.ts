import { describe, expect, it } from 'vitest';
import { createFakeApi, FAKE_PROBE_KEY } from '../../../test/fake-api.js';
import { loadApiFixture, loadSourceConfigFixture } from '../../../test/fixtures.js';
import { type ApiSourceConfig, type CollectorDeps, loadSpec, type Observation, type ProbeObservation } from '../index.js';
import { createProductionProbeCollector } from './production-probe.js';

const PRODUCTION = 'https://api.orders.example.test/v1';
const NOW = '2026-10-27T09:00:00.000Z';
const PROBE_KEYS = new Map([
  ['ORDERS_PROBE_KEY', FAKE_PROBE_KEY],
  ['ORDERS_SANDBOX_PROBE_KEY', 'fake-sandbox-probe-key'],
]);

type Production = NonNullable<ApiSourceConfig['production']>;

async function configWith(production: Partial<Production> = {}): Promise<ApiSourceConfig> {
  const config = await loadSourceConfigFixture('v1');
  return { ...config, production: { ...(config.production as Production), ...production } };
}

async function setup(observations: readonly Observation[] = [], now = NOW) {
  const api = await createFakeApi('v1');
  const deps: CollectorDeps = {
    clock: () => new Date(now),
    fetch: api.fetch,
    probeKeys: PROBE_KEYS,
    observations,
    spec: await loadSpec(await loadApiFixture('v1')),
  };
  return { api, deps };
}

const earlierProbe = (collectedAt: string, operation = 'getOrder'): ProbeObservation => ({
  kind: 'probe',
  collector: 'production-probe',
  collectedAt,
  operation,
  status: 304,
  durationMs: 12,
  headers: {},
});

describe('createProductionProbeCollector', () => {
  it('appliesTo_productionSet_returnsTrue', async () => {
    expect(createProductionProbeCollector().appliesTo(await loadSourceConfigFixture('v1'))).toBe(true);
  });

  it('appliesTo_noProduction_returnsFalse', () => {
    expect(createProductionProbeCollector().appliesTo({ probeTag: 'self-maintaining-mcp' })).toBe(false);
  });

  it('collect_v1_recordsOneObservationPerConfiguredOperation', async () => {
    const { api, deps } = await setup();

    const { observations, skipped } = await createProductionProbeCollector().collect(await configWith(), deps);

    expect((observations as ProbeObservation[]).map((o) => [o.collector, o.operation, o.status])).toEqual([
      ['production-probe', 'getOrder', 200],
      ['production-probe', 'listOrders', 200],
    ]);
    expect(api.requests.map((r) => `${r.method} ${r.url}`)).toEqual([
      `GET ${PRODUCTION}/orders/ord_1001`,
      `GET ${PRODUCTION}/orders?status=open&limit=2&cursor=2`,
    ]);
    expect(skipped).toEqual([]);
  });

  it('collect_nextRun_sendsLastEtagAndRecords304WithNoShape', async () => {
    const config = await configWith();
    const first = await setup();
    const { observations: earlier } = await createProductionProbeCollector().collect(config, first.deps);
    const next = await setup(earlier);

    const { observations } = await createProductionProbeCollector().collect(config, next.deps);

    expect(next.api.requests.map((r) => r.headers.get('if-none-match'))).toEqual(
      (earlier as ProbeObservation[]).map((o) => o.headers.etag),
    );
    expect((observations as ProbeObservation[]).map((o) => [o.status, 'shape' in o])).toEqual([
      [304, false],
      [304, false],
    ]);
  });

  it('collect_anyRequest_sendsProbeKeyAndProbeTag', async () => {
    const { api, deps } = await setup();

    await createProductionProbeCollector().collect(await configWith(), deps);

    expect(api.requests.map((r) => [r.headers.get('x-api-key'), r.headers.get('x-probe')])).toEqual([
      [FAKE_PROBE_KEY, 'self-maintaining-mcp'],
      [FAKE_PROBE_KEY, 'self-maintaining-mcp'],
    ]);
  });

  it('collect_operationByKey_isFoundAndCalled', async () => {
    const { api, deps } = await setup();

    await createProductionProbeCollector().collect(await configWith({ operations: ['GET /orders/{}'] }), deps);

    expect(api.requests.map((r) => r.url)).toEqual([`${PRODUCTION}/orders/ord_1001`]);
  });

  it.each([
    ['deleteOrder', /deleteOrder.*DELETE/],
    ['createRefund', /createRefund.*POST/],
  ])('collect_unsafe%sInOperations_failsWithNoRequestSent', async (operation, reason) => {
    const { api, deps } = await setup();

    await expect(createProductionProbeCollector().collect(await configWith({ operations: ['getOrder', operation] }), deps)).rejects.toThrow(reason);
    expect(api.requests).toEqual([]);
  });

  it('collect_operationNotInSpec_failsWithNoRequestSent', async () => {
    const { api, deps } = await setup();

    await expect(createProductionProbeCollector().collect(await configWith({ operations: ['cancelOrder'] }), deps)).rejects.toThrow(/cancelOrder/);
    expect(api.requests).toEqual([]);
  });

  it('collect_19Of20CallsAlreadyToday_sendsExactlyOne', async () => {
    const today = Array.from({ length: 19 }, (_, i) => earlierProbe(`2026-10-27T0${i % 9}:00:00.000Z`));
    const { api, deps } = await setup(today);

    const { observations, skipped } = await createProductionProbeCollector().collect(await configWith(), deps);

    expect(api.requests).toHaveLength(1);
    expect(observations.map((o) => (o as ProbeObservation).operation)).toEqual(['getOrder']);
    expect(skipped).toEqual([{ reason: 'over budget', subject: 'listOrders' }]);
  });

  it('collect_budgetSpentYesterday_resetsAtUtcMidnight', async () => {
    const yesterday = Array.from({ length: 20 }, () => earlierProbe('2026-10-26T23:59:59.000Z'));
    const { api, deps } = await setup(yesterday, '2026-10-27T00:00:00.000Z');

    await createProductionProbeCollector().collect(await configWith(), deps);

    expect(api.requests).toHaveLength(2);
  });

  it('collect_sandboxObservationsToday_doNotCountTowardBudget', async () => {
    const sandbox = Array.from({ length: 20 }, () => ({ ...earlierProbe(NOW), collector: 'sandbox-probe' as const }));
    const { api, deps } = await setup(sandbox);

    await createProductionProbeCollector().collect(await configWith(), deps);

    expect(api.requests).toHaveLength(2);
  });

  it('collect_sandboxEtag_isNotSentToProduction', async () => {
    const sandbox: ProbeObservation = { ...earlierProbe(NOW), collector: 'sandbox-probe', headers: { etag: '"sandboxetag00000"' } };
    const { api, deps } = await setup([sandbox]);

    await createProductionProbeCollector().collect(await configWith(), deps);

    expect(api.requests.map((r) => r.headers.get('if-none-match'))).toEqual([null, null]);
  });

  it('collect_missingProbeKey_failsWithNoRequestAndNoKeyInReason', async () => {
    const { api, deps } = await setup();

    const error = await createProductionProbeCollector()
      .collect(await configWith(), { ...deps, probeKeys: new Map([['ORDERS_SANDBOX_PROBE_KEY', 'fake-sandbox-probe-key']]) })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('ORDERS_PROBE_KEY');
    expect((error as Error).message).not.toContain('fake-sandbox-probe-key');
    expect(api.requests).toEqual([]);
  });

  it('collect_noSpec_rejectsWithoutRequests', async () => {
    const { api, deps } = await setup();
    const withoutSpec = Object.fromEntries(Object.entries(deps).filter(([key]) => key !== 'spec')) as CollectorDeps;

    await expect(createProductionProbeCollector().collect(await configWith(), withoutSpec)).rejects.toThrow(/spec/);
    expect(api.requests).toEqual([]);
  });
});
