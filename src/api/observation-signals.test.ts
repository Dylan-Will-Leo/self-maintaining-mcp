import { describe, expect, it } from 'vitest';
import healthyTools from '../../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import { collectFixtureObservations, FIXTURE_COLLECTED_AT } from '../../test/fake-api.js';
import { loadApiFixture, loadBindingsFixture, loadSpecSettingsFixture } from '../../test/fixtures.js';
import {
  computeObservationSignals,
  loadSpec,
  type Observation,
  type ObservationSignals,
  type ProbeObservation,
  type ResponseShape,
  type SpecContext,
  signalsDisagree,
  type TrafficObservation,
} from './index.js';

const settings = await loadSpecSettingsFixture();
const v1 = await loadSpec(await loadApiFixture('v1'));
const WINDOW = { now: FIXTURE_COLLECTED_AT, trafficWindowHours: settings.signals.trafficWindowHours };

const GET_ORDER_SCHEMA = '/paths/~1orders~1{orderId}/get/responses/200/content/application~1json/schema';
const LIST_ORDERS_SCHEMA = '/paths/~1orders/get/responses/200/content/application~1json/schema';

const aContext = async (observations: readonly Observation[], after = 'v1'): Promise<SpecContext> => ({
  server: 'orders',
  before: v1,
  after: after === 'v1' ? v1 : await loadSpec(await loadApiFixture(after)),
  observations,
  bindings: await loadBindingsFixture('v1'),
  tools: healthyTools.tools,
});

const signalsOf = async (observations: readonly Observation[]): Promise<ObservationSignals> => computeObservationSignals(await aContext(observations), WINDOW);

const ORDER_FIELDS: Record<string, ResponseShape> = { customer: { type: 'string' }, orderId: { type: 'string' }, status: { type: 'string' }, totalCents: { type: 'integer' } };
const ORDER: ResponseShape = { type: 'object', properties: ORDER_FIELDS };

const aProbe = (overrides: Partial<ProbeObservation> = {}): ProbeObservation => ({
  kind: 'probe',
  collector: 'sandbox-probe',
  collectedAt: '2026-10-25T12:00:00.000Z',
  operation: 'getOrder',
  status: 200,
  durationMs: 40,
  headers: { contentType: 'application/json' },
  shape: ORDER,
  ...overrides,
});

const aTraffic = (overrides: Partial<TrafficObservation> = {}): TrafficObservation => ({
  kind: 'traffic',
  collector: 'gateway-logs',
  hour: '2026-10-25T09:00:00.000Z',
  method: 'get',
  path: '/orders/{orderId}',
  operation: 'getOrder',
  status: 200,
  count: 3,
  p95Ms: 120,
  ...overrides,
});

const withProperties = (properties: Record<string, ResponseShape>): ResponseShape => ({ type: 'object', properties });

describe('computeObservationSignals', () => {
  it('computeObservationSignals_v1WithHealthyGateway_givesSignalsThatAllAgreeWithTheSpec', async () => {
    const signals = await signalsOf(await collectFixtureObservations('v1', { gateway: 'healthy' }));

    expect(signals.probes.map((p) => `${p.operation} ${p.collector}`)).toEqual([
      'createRefund sandbox-probe',
      'deleteOrder sandbox-probe',
      'getOrder production-probe',
      'getOrder sandbox-probe',
      'listOrders production-probe',
      'listOrders sandbox-probe',
    ]);
    expect(signals.probes.filter((p) => !p.documentedStatus || p.shape.length > 0)).toEqual([]);
    expect(signals.traffic.length).toBeGreaterThan(0);
    expect(signals.traffic.filter((t) => t.operation === undefined)).toEqual([]);
    expect(signalsDisagree(signals, v1)).toBe(false);
  });

  it('computeObservationSignals_v1Drifted_givesOneProbeSignalMissingCustomer', async () => {
    const observations = await collectFixtureObservations('v1-drifted', { collectors: ['spec-source', 'sandbox-probe'] });

    const signals = await signalsOf(observations);

    const drifted = signals.probes.filter((p) => p.shape.length > 0);
    expect(drifted).toHaveLength(1);
    expect(drifted[0]).toMatchObject({
      operation: 'getOrder',
      collector: 'sandbox-probe',
      status: 200,
      documentedStatus: true,
      shape: [{ location: `${GET_ORDER_SCHEMA}/properties/customer`, change: 'removed' }],
    });
    expect(signalsDisagree(signals, v1)).toBe(true);
  });

  it('computeObservationSignals_undocumentedPathGateway_givesATrafficSignalWithNoOperation', async () => {
    const signals = await signalsOf(await collectFixtureObservations('v1', { gateway: 'undocumented-path' }));

    const undocumented = signals.traffic.filter((t) => t.operation === undefined);
    expect(undocumented).toHaveLength(1);
    expect(undocumented[0]).toMatchObject({ method: 'get', path: '/orders/{}/history' });
    expect(undocumented[0]).not.toHaveProperty('operation');
    expect(undocumented[0]?.count).toBeGreaterThan(0);
    expect(signalsDisagree(signals, v1)).toBe(true);
  });

  it('computeObservationSignals_secondRunOf304s_keepsThePreviousShape', async () => {
    const signals = await signalsOf(await collectFixtureObservations('v1', { runs: 2 }));

    const production = signals.probes.filter((p) => p.collector === 'production-probe');
    expect(production.map((p) => [p.operation, p.status, p.shape])).toEqual([
      ['getOrder', 200, []],
      ['listOrders', 200, []],
    ]);
  });

  it('computeObservationSignals_onlyTheNewestProbePerOperationAndCollector_counts', async () => {
    const signals = await signalsOf([
      aProbe({ collectedAt: '2026-10-25T10:00:00.000Z', shape: withProperties({ orderId: { type: 'string' } }) }),
      aProbe({ collectedAt: '2026-10-25T11:00:00.000Z' }),
    ]);

    expect(signals.probes).toEqual([
      { operation: 'getOrder', collector: 'sandbox-probe', lastSeen: '2026-10-25T11:00:00.000Z', status: 200, documentedStatus: true, shape: [] },
    ]);
  });

  it('computeObservationSignals_unreachableAfterAResponse_keepsThePreviousProbe', async () => {
    const signals = await signalsOf([aProbe(), aProbe({ collectedAt: '2026-10-25T13:00:00.000Z', status: 0, headers: {}, shape: undefined })]);

    expect(signals.probes).toMatchObject([{ status: 200, lastSeen: '2026-10-25T12:00:00.000Z', shape: [] }]);
  });

  it('computeObservationSignals_onlyUnreachableOr304_givesNoProbeSignal', async () => {
    const signals = await signalsOf([aProbe({ status: 0, headers: {}, shape: undefined }), aProbe({ collector: 'production-probe', status: 304, shape: undefined })]);

    expect(signals.probes).toEqual([]);
  });

  it('computeObservationSignals_304WithDeprecationHeaders_keepsTheShapeAndTakesTheNewHeaders', async () => {
    const signals = await signalsOf([
      aProbe({ collector: 'production-probe' }),
      aProbe({ collector: 'production-probe', collectedAt: '2026-10-25T13:00:00.000Z', status: 304, headers: { deprecation: '@1767225600', sunset: 'Thu, 31 Dec 2026 00:00:00 GMT' }, shape: undefined }),
    ]);

    expect(signals.probes).toEqual([
      {
        operation: 'getOrder',
        collector: 'production-probe',
        lastSeen: '2026-10-25T13:00:00.000Z',
        status: 200,
        documentedStatus: true,
        shape: [],
        deprecation: '@1767225600',
        sunset: 'Thu, 31 Dec 2026 00:00:00 GMT',
      },
    ]);
    expect(signalsDisagree(signals, v1)).toBe(true);
  });

  it.each([
    ['a listed status', 404, true],
    ['an unlisted status', 500, false],
  ])('computeObservationSignals_%s_setsDocumentedStatus', async (_case, status, documented) => {
    const signals = await signalsOf([aProbe({ status, shape: undefined })]);

    expect(signals.probes[0]).toMatchObject({ status, documentedStatus: documented, shape: [] });
  });

  it('computeObservationSignals_changedFieldType_reportsTypeChangedAtTheDocumentedType', async () => {
    const signals = await signalsOf([aProbe({ shape: withProperties({ ...ORDER_FIELDS, totalCents: { type: 'string' } }) })]);

    expect(signals.probes[0]?.shape).toEqual([{ location: `${GET_ORDER_SCHEMA}/properties/totalCents/type`, change: 'type-changed', before: '"integer"', after: '"string"' }]);
  });

  it('computeObservationSignals_undocumentedField_reportsItAdded', async () => {
    const signals = await signalsOf([aProbe({ shape: withProperties({ ...ORDER_FIELDS, currency: { type: 'string' } }) })]);

    expect(signals.probes[0]?.shape).toEqual([{ location: `${GET_ORDER_SCHEMA}/properties/currency`, change: 'added', after: '{"type":"string"}' }]);
  });

  it('computeObservationSignals_missingOptionalField_isNoChange', async () => {
    const page = withProperties({ orders: { type: 'array', items: ORDER } });

    const signals = await signalsOf([aProbe({ operation: 'listOrders', shape: page })]);

    expect(signals.probes[0]?.shape).toEqual([]);
  });

  it('computeObservationSignals_arrayItemMissingARequiredField_reportsItUnderItems', async () => {
    const page = withProperties({ nextCursor: { type: 'string' }, orders: { type: 'array', items: withProperties({ orderId: { type: 'string' }, status: { type: 'string' }, totalCents: { type: 'integer' } }) } });

    const signals = await signalsOf([aProbe({ operation: 'listOrders', shape: page })]);

    expect(signals.probes[0]?.shape).toMatchObject([{ location: `${LIST_ORDERS_SCHEMA}/properties/orders/items/properties/customer`, change: 'removed' }]);
  });

  it('computeObservationSignals_probeOfAnOperationNotInTheNewestSpec_isLeftToTheSpecDelta', async () => {
    expect((await signalsOf([aProbe({ operation: 'cancelOrder' })])).probes).toEqual([]);
  });

  it('computeObservationSignals_traffic_sumsCountsPerStatusOverTheWindow', async () => {
    const signals = await signalsOf([
      aTraffic(),
      aTraffic({ hour: '2026-10-25T10:00:00.000Z', count: 2 }),
      aTraffic({ hour: '2026-10-25T10:00:00.000Z', status: 404, count: 1 }),
      aTraffic({ hour: '2026-10-01T10:00:00.000Z', count: 50 }),
    ]);

    expect(signals.traffic).toEqual([
      { method: 'get', path: '/orders/{orderId}', operation: 'getOrder', count: 6, statuses: { '200': 5, '404': 1 }, firstSeen: '2026-10-25T09:00:00.000Z', lastSeen: '2026-10-25T10:00:00.000Z' },
    ]);
  });

  it('computeObservationSignals_trafficOnAPathTheNewestSpecNowDocuments_namesItsOperation', async () => {
    const ctx = await aContext([aTraffic({ method: 'post', path: '/orders/{}/cancel', operation: undefined })], 'v2-added-endpoint');

    expect(computeObservationSignals(ctx, WINDOW).traffic).toMatchObject([{ path: '/orders/{}/cancel', operation: 'cancelOrder' }]);
  });
});
