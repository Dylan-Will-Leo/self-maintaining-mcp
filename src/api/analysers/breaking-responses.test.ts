import { describe, expect, it } from 'vitest';
import { unusedModel } from '../../../test/fake-model.js';
import { createMemoryDeadLetterSink } from '../../shared/index.js';
import healthyTools from '../../../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import { loadApiFixture, loadBindingsFixture, loadSpecSettingsFixture } from '../../../test/fixtures.js';
import { type ApiSpec, loadSpec, runSpecAgent, type SpecContext } from '../index.js';
import { createBreakingResponsesAnalyser } from './breaking-responses.js';

const settings = await loadSpecSettingsFixture();

const NOW = new Date('2026-11-09T10:00:00.000Z');
const load = async (name: string) => loadSpec(await loadApiFixture(name));
const GET_ORDER = '/paths/~1orders~1{orderId}/get/responses/200/content/application~1json/schema/properties';
const LIST_ORDERS = '/paths/~1orders/get/responses/200/content/application~1json/schema/properties/orders/items/properties';

const reportFor = async (after: string | ApiSpec, bindings?: SpecContext['bindings']) => {
  const ctx: SpecContext = {
    server: 'orders',
    before: await load('v1'),
    after: typeof after === 'string' ? await load(after) : after,
    observations: [],
    bindings: bindings ?? (await loadBindingsFixture('v1')),
    tools: healthyTools.tools,
  };
  return runSpecAgent(ctx, { settings, analysers: [createBreakingResponsesAnalyser(settings.analysers['breaking-responses'])], clock: () => NOW, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() });
};

const summary = (report: Awaited<ReturnType<typeof reportFor>>) => report.findings.map((f) => [f.target.name, f.urgency]).sort(([a], [b]) => String(a).localeCompare(String(b)));
const byOperation = (report: Awaited<ReturnType<typeof reportFor>>) => Object.fromEntries(report.findings.map((f) => [f.target.name, f]));

const BOUND_TO_GET_ORDER = [
  { source: 'config', ref: 'api-bindings.yaml', detail: '`create_refund` calls `getOrder`' },
  { source: 'config', ref: 'api-bindings.yaml', detail: '`get_order` calls `getOrder`' },
];

describe('breakingResponsesAnalyser', () => {
  it('analyse_removedResponseField_reportsCriticalFindingsOnGetOrderAndListOrders', async () => {
    const report = await reportFor('v2-removed-response-field');

    expect(report.skipped).toEqual([]);
    expect(summary(report)).toEqual([
      ['getOrder', 'critical'],
      ['listOrders', 'critical'],
    ]);
    const { getOrder, listOrders } = byOperation(report);
    expect(getOrder).toMatchObject({
      analyser: 'breaking-responses',
      category: 'compatibility',
      confidence: 1,
      method: 'rules',
      target: { kind: 'operation', name: 'getOrder' },
      evidence: [{ source: 'spec', ref: `${GET_ORDER}/customer`, detail: 'removed' }, ...BOUND_TO_GET_ORDER],
    });
    expect(getOrder?.title).toContain('`create_refund`, `get_order`');
    expect(getOrder?.suggestion).toMatch(/stop reading `customer`/i);
    expect(listOrders?.evidence).toEqual([
      { source: 'spec', ref: `${LIST_ORDERS}/customer`, detail: 'removed' },
      { source: 'config', ref: 'api-bindings.yaml', detail: '`list_orders` calls `listOrders`' },
    ]);
    expect(listOrders?.suggestion).toMatch(/stop reading `orders\[\]\.customer`/i);
  });

  it('analyse_changedType_reportsCriticalFindingsOnGetOrderAndListOrders', async () => {
    const report = await reportFor('v2-changed-type');

    expect(summary(report)).toEqual([
      ['getOrder', 'critical'],
      ['listOrders', 'critical'],
    ]);
    const { getOrder } = byOperation(report);
    expect(getOrder?.evidence).toEqual([{ source: 'spec', ref: `${GET_ORDER}/totalCents/type`, detail: 'type-changed: "integer" → "number"' }, ...BOUND_TO_GET_ORDER]);
    expect(getOrder?.suggestion).toMatch(/accept `number` for `totalCents`/i);
  });

  it('analyse_enumChanges_reportsTheAddedValueOnly', async () => {
    const report = await reportFor('v2-enum-changes');

    expect(summary(report)).toEqual([
      ['getOrder', 'critical'],
      ['listOrders', 'critical'],
    ]);
    const { getOrder, listOrders } = byOperation(report);
    expect(getOrder?.evidence).toEqual([{ source: 'spec', ref: `${GET_ORDER}/status/enum`, detail: 'enum-added: "cancelled"' }, ...BOUND_TO_GET_ORDER]);
    expect(listOrders?.evidence.filter((e) => e.source === 'spec')).toEqual([{ source: 'spec', ref: `${LIST_ORDERS}/status/enum`, detail: 'enum-added: "cancelled"' }]);
    expect(getOrder?.suggestion).toMatch(/accept `cancelled` in `status`/i);
    expect(report.findings.flatMap((f) => [f.title, f.suggestion]).join(' ')).not.toContain('refunded');
  });

  it('analyse_removedStatus_reportsTheStatus', async () => {
    const text = (await loadApiFixture('v1')).replace(/ {8}'422':\n {10}description: .*\n/, '');

    const report = await reportFor(await loadSpec(text));

    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      urgency: 'critical',
      target: { kind: 'operation', name: 'createRefund' },
      evidence: [
        { source: 'spec', ref: '/paths/~1orders~1{orderId}~1refunds/post/responses/422', detail: 'removed' },
        { source: 'config', ref: 'api-bindings.yaml', detail: '`create_refund` calls `createRefund`' },
      ],
    });
    expect(report.findings[0]?.suggestion).toMatch(/stop expecting status `422`/i);
  });

  it('analyse_breakingChangeWithNoBoundTool_reportsMediumUrgency', async () => {
    const bindings = { bindings: (await loadBindingsFixture('v1')).bindings.filter((b) => b.tool !== 'list_orders') };

    const report = await reportFor('v2-changed-type', bindings);

    const { listOrders } = byOperation(report);
    expect(listOrders?.urgency).toBe('medium');
    expect(listOrders?.evidence.map((e) => e.source)).toEqual(['spec']);
    expect(listOrders?.suggestion).toMatch(/nothing to change/i);
  });

  it('analyse_v1AgainstItself_reportsNothing', async () => {
    expect((await reportFor('v1')).findings).toEqual([]);
  });

  it('analyse_newOptionalField_reportsNothing', async () => {
    expect((await reportFor('v2-new-field')).findings).toEqual([]);
  });

  it('analyse_requestOnlyChanges_reportsNothing', async () => {
    for (const fixture of ['v2-required-field', 'v2-unbound-change', 'v2-removed-endpoint']) {
      expect((await reportFor(fixture)).findings).toEqual([]);
    }
  });
});
