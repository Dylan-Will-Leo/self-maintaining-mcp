import { describe, expect, it } from 'vitest';
import healthyTools from '../../../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import { collectFixtureObservations, FIXTURE_COLLECTED_AT } from '../../../test/fake-api.js';
import { unusedModel } from '../../../test/fake-model.js';
import { loadApiFixture, loadBindingsFixture, loadSpecSettingsFixture } from '../../../test/fixtures.js';
import { createMemoryDeadLetterSink } from '../../shared/index.js';
import { loadSpec, type Observation, type ProbeSignal, type ProbeObservation, type ResponseShape, runSpecAgent, type SpecContext, type ToolBindings } from '../index.js';
import { createSpecDriftAnalyser } from './spec-drift.js';

const settings = await loadSpecSettingsFixture();
const GET_ORDER_SCHEMA = '/paths/~1orders~1{orderId}/get/responses/200/content/application~1json/schema';
const PROBED_AT = '2026-10-25T12:00:00.000Z';
const PROBE_REF = `sandbox-probe getOrder ${PROBED_AT}`;
const NO_BINDINGS: ToolBindings = { bindings: [] };

const reportFor = async (fixture: string, observations: readonly Observation[], bindings?: ToolBindings, specText?: string) => {
  const spec = await loadSpec(specText ?? (await loadApiFixture(fixture)));
  const ctx: SpecContext = {
    server: 'orders',
    before: spec,
    after: spec,
    observations,
    bindings: bindings ?? (await loadBindingsFixture(fixture)),
    tools: healthyTools.tools,
  };
  return runSpecAgent(ctx, {
    settings,
    analysers: [createSpecDriftAnalyser(settings.analysers['spec-drift'])],
    clock: () => FIXTURE_COLLECTED_AT,
    model: unusedModel(),
    deadLetters: createMemoryDeadLetterSink(),
  });
};

const ORDER_FIELDS: Record<string, ResponseShape> = { customer: { type: 'string' }, orderId: { type: 'string' }, status: { type: 'string' }, totalCents: { type: 'integer' } };

const aProbe = (overrides: Partial<ProbeObservation> = {}): ProbeObservation => ({
  kind: 'probe',
  collector: 'sandbox-probe',
  collectedAt: PROBED_AT,
  operation: 'getOrder',
  status: 200,
  durationMs: 40,
  headers: { contentType: 'application/json' },
  shape: { type: 'object', properties: ORDER_FIELDS },
  ...overrides,
});

const anOrder = (properties: Record<string, ResponseShape>): ResponseShape => ({ type: 'object', properties });

describe('specDriftAnalyser', () => {
  it('analyse_v1Drifted_reportsOneHighFindingOnGetOrderNamingGetOrderAndCustomer', async () => {
    const report = await reportFor('v1-drifted', await collectFixtureObservations('v1-drifted'));

    expect(report.skipped).toEqual([]);
    expect(report.findings).toHaveLength(1);
    const [finding] = report.findings;
    expect(finding).toMatchObject({
      analyser: 'spec-drift',
      category: 'compatibility',
      urgency: 'high',
      confidence: 1,
      method: 'rules',
      target: { kind: 'operation', name: 'getOrder' },
    });
    expect(finding?.title).toContain('`customer`');
    expect(finding?.title).toContain('`get_order`');
    expect(finding?.evidence).toContainEqual({ source: 'probe', ref: `sandbox-probe getOrder ${FIXTURE_COLLECTED_AT.toISOString()}`, detail: '`customer` missing, documented as `string`' });
    expect(finding?.evidence).toContainEqual({ source: 'config', ref: 'api-bindings.yaml', detail: '`get_order` calls `getOrder`' });
    expect(finding?.suggestion).toMatch(/tolerate a missing `customer`/);
  });

  it('analyse_v1WithRecordedResponsesAndHealthyGateway_reportsNothing', async () => {
    const report = await reportFor('v1', await collectFixtureObservations('v1', { gateway: 'healthy' }));

    expect(report.findings).toEqual([]);
  });

  it('analyse_unreachableProbe_reportsNothing', async () => {
    const report = await reportFor('v1', [aProbe({ status: 0, shape: anOrder({}) })]);

    expect(report.findings).toEqual([]);
  });

  it('analyse_changedTypeOnUnboundOperation_reportsMediumWithBothTypes', async () => {
    const report = await reportFor('v1', [aProbe({ shape: anOrder({ ...ORDER_FIELDS, totalCents: { type: 'string' } }) })], NO_BINDINGS);

    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      urgency: 'medium',
      evidence: [{ source: 'probe', ref: PROBE_REF, detail: '`totalCents` documented as `integer`, returned as `string`' }],
    });
    expect(report.findings[0]?.title).toContain('No tool calls it.');
  });

  it('analyse_undocumentedStatusOnBoundOperation_reportsHighWithTheDocumentedStatuses', async () => {
    const report = await reportFor('v1', [aProbe({ status: 418, shape: anOrder({}) })]);

    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({ urgency: 'high' });
    expect(report.findings[0]?.evidence[0]).toEqual({ source: 'probe', ref: PROBE_REF, detail: 'status `418` not documented; documented: `200`, `404`' });
  });

  it('analyse_onlyAnExtraField_reportsLowEvenWhenBound', async () => {
    const report = await reportFor('v1', [aProbe({ shape: anOrder({ ...ORDER_FIELDS, currency: { type: 'string' } }) })]);

    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      urgency: 'low',
      evidence: [{ source: 'probe', ref: PROBE_REF, detail: '`currency` not in the schema' }, expect.objectContaining({ source: 'config' }), expect.objectContaining({ source: 'config' })],
    });
  });

  it('analyse_driftSeenByBothProbes_reportsOneFindingWithEveryDriftedField', async () => {
    const production = 'production-probe';
    const report = await reportFor('v1', [
      aProbe({ shape: anOrder({ orderId: { type: 'string' }, status: { type: 'string' }, totalCents: { type: 'integer' } }) }),
      aProbe({ collector: production, shape: anOrder({ orderId: { type: 'string' }, status: { type: 'integer' }, totalCents: { type: 'integer' } }) }),
    ]);

    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]?.title).toContain('1 more drifted field or status.');
    expect(report.findings[0]?.evidence.filter((e) => e.source === 'probe')).toEqual([
      { source: 'probe', ref: `${production} getOrder ${PROBED_AT}`, detail: '`customer` missing, documented as `string`' },
      { source: 'probe', ref: `${production} getOrder ${PROBED_AT}`, detail: '`status` documented as `string`, returned as `integer`' },
      { source: 'probe', ref: PROBE_REF, detail: '`customer` missing, documented as `string`' },
    ]);
  });

  it('analyse_missingFieldAndExtraField_suggestsAddingTheExtraFieldToo', async () => {
    const withoutCustomer = Object.fromEntries(Object.entries(ORDER_FIELDS).filter(([name]) => name !== 'customer'));
    const report = await reportFor('v1', [aProbe({ shape: anOrder({ ...withoutCustomer, currency: { type: 'string' } }) })]);

    expect(report.findings[0]?.urgency).toBe('high');
    expect(report.findings[0]?.suggestion).toMatch(/tolerate a missing `customer`\. Also add `currency` to the spec\./);
  });

  it('analyse_wrongTypeInAMapValue_labelsTheMapEntry', async () => {
    const withMetadata = (await loadApiFixture('v1'))
      .replaceAll('\r\n', '\n')
      .replace('        customer:\n          type: string\n', '        customer:\n          type: string\n        metadata:\n          type: object\n          additionalProperties:\n            type: string\n');
    const report = await reportFor('v1', [aProbe({ shape: anOrder({ ...ORDER_FIELDS, metadata: anOrder({ gift: { type: 'boolean' } }) }) })], undefined, withMetadata);

    expect(report.findings[0]?.evidence[0]).toEqual({ source: 'probe', ref: PROBE_REF, detail: '`metadata.*` documented as `string`, returned as `boolean`' });
  });

  it('analyse_signalOfStatusZero_reportsNothing', async () => {
    const analyser = createSpecDriftAnalyser(settings.analysers['spec-drift']);
    const spec = await loadSpec(await loadApiFixture('v1'));
    const ctx: SpecContext = { server: 'orders', before: spec, after: spec, observations: [], bindings: NO_BINDINGS, tools: healthyTools.tools };
    const signal: ProbeSignal = { operation: 'getOrder', collector: 'sandbox-probe', lastSeen: PROBED_AT, status: 0, documentedStatus: false, shape: [{ location: `${GET_ORDER_SCHEMA}/properties/customer`, change: 'removed' }] };

    const findings = await analyser.analyse(ctx, { matched: [], added: [], removed: [], servers: [] }, { probes: [signal], traffic: [] }, { clock: () => FIXTURE_COLLECTED_AT });

    expect(findings).toEqual([]);
  });
});
