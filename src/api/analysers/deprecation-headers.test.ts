import { describe, expect, it } from 'vitest';
import healthyTools from '../../../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import { collectFixtureObservations, FIXTURE_COLLECTED_AT } from '../../../test/fake-api.js';
import { unusedModel } from '../../../test/fake-model.js';
import { loadApiFixture, loadBindingsFixture, loadSpecSettingsFixture } from '../../../test/fixtures.js';
import { createMemoryDeadLetterSink } from '../../shared/index.js';
import { loadSpec, type Observation, type ProbeObservation, runSpecAgent, type SpecContext, type ToolBindings } from '../index.js';
import { createDeprecationHeadersAnalyser } from './deprecation-headers.js';

const settings = await loadSpecSettingsFixture();
const section = settings.analysers['deprecation-headers'];
const PROBED_AT = '2026-10-25T12:00:00.000Z';
const NO_BINDINGS: ToolBindings = { bindings: [] };

type Options = { readonly spec?: string; readonly bindings?: ToolBindings; readonly now?: Date };

const reportFor = async (observations: readonly Observation[], options: Options = {}) => {
  const spec = await loadSpec(await loadApiFixture(options.spec ?? 'v1'));
  const ctx: SpecContext = {
    server: 'orders',
    before: spec,
    after: spec,
    observations,
    bindings: options.bindings ?? (await loadBindingsFixture('v1')),
    tools: healthyTools.tools,
  };
  return runSpecAgent(ctx, {
    settings,
    analysers: [createDeprecationHeadersAnalyser(section)],
    clock: () => options.now ?? FIXTURE_COLLECTED_AT,
    model: unusedModel(),
    deadLetters: createMemoryDeadLetterSink(),
  });
};

const aProbe = (headers: ProbeObservation['headers']): ProbeObservation => ({
  kind: 'probe',
  collector: 'sandbox-probe',
  collectedAt: PROBED_AT,
  operation: 'getOrder',
  status: 200,
  durationMs: 40,
  headers: { contentType: 'application/json', ...headers },
  shape: { type: 'object', properties: { customer: { type: 'string' }, orderId: { type: 'string' }, status: { type: 'string' }, totalCents: { type: 'integer' } } },
});

describe('deprecationHeadersAnalyser', () => {
  it('analyse_v1DeprecationHeader_reportsOneHighFindingOnListOrdersWithTheSunsetDate', async () => {
    const report = await reportFor(await collectFixtureObservations('v1-deprecation-header'));

    expect(report.skipped).toEqual([]);
    expect(report.findings).toHaveLength(1);
    const [finding] = report.findings;
    expect(finding).toMatchObject({
      analyser: 'deprecation-headers',
      category: 'compatibility',
      urgency: 'high',
      confidence: 1,
      method: 'rules',
      target: { kind: 'operation', name: 'listOrders' },
    });
    expect(finding?.title).toBe("`listOrders` responses carry a `Sunset` header with a sunset on 2026-11-15, but the spec doesn't mark it deprecated. `list_orders` calls it.");
    expect(finding?.evidence).toContainEqual({
      source: 'probe',
      ref: `sandbox-probe listOrders ${FIXTURE_COLLECTED_AT.toISOString()}`,
      detail: 'Sunset: Sun, 15 Nov 2026 00:00:00 GMT (2026-11-15)',
    });
    expect(finding?.evidence).toContainEqual({ source: 'probe', ref: `production-probe listOrders ${FIXTURE_COLLECTED_AT.toISOString()}`, detail: 'Deprecation: @1790812800 (2026-10-01)' });
    expect(finding?.evidence).toContainEqual({ source: 'config', ref: 'api-bindings.yaml', detail: '`list_orders` calls `listOrders`' });
    expect(finding?.suggestion).toBe('Move `list_orders` to a replacement before 2026-11-15. Ask the API\'s owner to mark `listOrders` deprecated in the spec.');
  });

  it('analyse_operationMarkedDeprecatedInTheSpec_reportsNothing', async () => {
    const report = await reportFor(await collectFixtureObservations('v1-deprecation-header'), { spec: 'v2-deprecated-endpoint' });

    expect(report.findings).toEqual([]);
  });

  it('analyse_v1WithRecordedResponsesAndHealthyGateway_reportsNothing', async () => {
    const report = await reportFor(await collectFixtureObservations('v1', { gateway: 'healthy' }));

    expect(report.findings).toEqual([]);
  });

  it('analyse_sunsetBeyondTheWindow_reportsMedium', async () => {
    const report = await reportFor([aProbe({ sunset: 'Fri, 01 Jan 2027 00:00:00 GMT' })]);

    expect(report.findings.map((f) => f.urgency)).toEqual(['medium']);
  });

  it('analyse_nearSunsetOnAnUnboundOperation_reportsMediumAndNoToolChange', async () => {
    const report = await reportFor([aProbe({ sunset: 'Sun, 01 Nov 2026 00:00:00 GMT' })], { bindings: NO_BINDINGS });

    expect(report.findings.map((f) => [f.urgency, f.title, f.suggestion])).toEqual([
      [
        'medium',
        "`getOrder` responses carry a `Sunset` header with a sunset on 2026-11-01, but the spec doesn't mark it deprecated. No tool calls it.",
        "No tool needs to change. Ask the API's owner to mark `getOrder` deprecated in the spec.",
      ],
    ]);
  });

  it('analyse_sunsetPassed_saysToMoveNow', async () => {
    const report = await reportFor([aProbe({ sunset: 'Sun, 01 Nov 2026 00:00:00 GMT' })], { now: new Date('2026-11-02T00:00:00.000Z') });

    expect(report.findings.map((f) => [f.urgency, f.title, f.suggestion])).toEqual([
      [
        'high',
        "`getOrder` responses carry a `Sunset` header, whose sunset 2026-11-01 has passed, but the spec doesn't mark it deprecated. `create_refund`, `get_order` call it.",
        "Move `create_refund`, `get_order` to a replacement now. Ask the API's owner to mark `getOrder` deprecated in the spec.",
      ],
    ]);
  });

  it.each([
    ['an RFC 9745 epoch', '@1790812800', '2026-10-01'],
    ['an HTTP date', 'Thu, 01 Oct 2026 00:00:00 GMT', '2026-10-01'],
  ])('analyse_deprecationOnlyAs %s_reportsMediumWithTheDate', async (_case, deprecation, date) => {
    const report = await reportFor([aProbe({ deprecation })]);

    const [finding] = report.findings;
    expect(finding?.urgency).toBe('medium');
    expect(finding?.title).toBe("`getOrder` responses carry a `Deprecation` header, but the spec doesn't mark it deprecated. `create_refund`, `get_order` call it.");
    expect(finding?.evidence[0]?.detail).toBe(`Deprecation: ${deprecation} (${date})`);
    expect(finding?.suggestion).toBe("Plan to move `create_refund`, `get_order` to a replacement. Ask the API's owner to mark `getOrder` deprecated in the spec.");
  });

  it.each([
    ['a sunset that is not an HTTP date', { sunset: '2026-11-15' }, 'Sunset: 2026-11-15 (not a date)'],
    ['a deprecation of true, from an early draft', { deprecation: 'true' }, 'Deprecation: true (not a date)'],
    ['an impossible day', { sunset: 'Mon, 30 Feb 2026 00:00:00 GMT' }, 'Sunset: Mon, 30 Feb 2026 00:00:00 GMT (not a date)'],
  ])('analyse_unparseableHeader %s_reportsItWithoutADate', async (_case, headers, detail) => {
    const report = await reportFor([aProbe(headers)]);

    const [finding] = report.findings;
    expect(finding?.urgency).toBe('medium');
    expect(finding?.evidence[0]?.detail).toBe(detail);
  });

  it('analyse_unreachableProbe_reportsNothing', async () => {
    const report = await reportFor([{ ...aProbe({ sunset: 'Sun, 01 Nov 2026 00:00:00 GMT' }), status: 0 }]);

    expect(report.findings).toEqual([]);
  });
});
