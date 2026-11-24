import { describe, expect, it } from 'vitest';
import healthyTools from '../../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import { createFakeModel } from '../../test/fake-model.js';
import { loadApiFixture, loadBindingsFixture, loadSpecSettingsFixture } from '../../test/fixtures.js';
import { createMemoryDeadLetterSink } from '../shared/index.js';
import { type ApiSpec, loadSpec, phase1SpecAnalysers, renderSpecReport, runSpecAgent, type SpecContext } from './index.js';

const settings = await loadSpecSettingsFixture();

const NOW = new Date('2026-10-26T00:00:00Z');

const load = async (name: string) => loadSpec(await loadApiFixture(name));

const listOrdersMovedToPurchases = async () => loadSpec((await loadApiFixture('v1')).replace(/^ {2}\/orders:$/m, '  /purchases:'));

const reportFor = async (after: ApiSpec, bindings = 'v1') => {
  const ctx: SpecContext = {
    server: 'orders',
    before: await load('v1'),
    after,
    observations: [],
    bindings: await loadBindingsFixture(bindings),
    tools: healthyTools.tools,
  };
  return runSpecAgent(ctx, { settings, analysers: phase1SpecAnalysers(settings), clock: () => NOW, model: createFakeModel(), deadLetters: createMemoryDeadLetterSink() });
};

const findingsOf = async (after: ApiSpec, bindings?: string) =>
  (await reportFor(after, bindings)).findings.map((f) => `${f.analyser} → ${f.target.name}, ${f.urgency}`).sort();

describe('runSpecAgent phase 1', () => {
  it.each([
    ['v1', 'v1', []],
    ['v2-removed-endpoint', 'v1', ['removed-operations → deleteOrder, critical']],
    ['v2-required-field', 'v1', ['breaking-requests → createRefund, critical']],
    ['v2-removed-response-field', 'v1', ['breaking-responses → getOrder, critical', 'breaking-responses → listOrders, critical']],
    ['v2-changed-type', 'v1', ['breaking-responses → getOrder, critical', 'breaking-responses → listOrders, critical']],
    [
      'v2-enum-changes',
      'v1',
      ['breaking-responses → getOrder, critical', 'breaking-responses → listOrders, critical', 'new-fields → getOrder, low', 'new-fields → listOrders, low'],
    ],
    ['v2-auth-changed', 'v1', ['auth-changes → getOrder, critical']],
    ['v2-deprecated-endpoint', 'v1', ['deprecated-operations → listOrders, high']],
    ['v2-renamed-operation', 'v1', ['renamed-operations → listOrders, critical']],
    ['v2-added-endpoint', 'v1', ['new-operations → cancelOrder, low']],
    ['v2-new-field', 'v1', ['new-fields → listOrders, low']],
    ['v2-unbound-change', 'v2-unbound-change', ['breaking-requests → deleteOrder, medium']],
  ])('runSpecAgent_%s_reportsExactlyItsFindings', async (fixture, bindings, expected) => {
    expect(await findingsOf(await load(fixture), bindings)).toEqual(expected);
  });

  it('runSpecAgent_operationMovedKeepingItsId_reportsOnlyTheMove', async () => {
    expect(await findingsOf(await listOrdersMovedToPurchases())).toEqual(['renamed-operations → listOrders, critical']);
  });

  it('renderSpecReport_enumChanges_rendersTheDemoReport', async () => {
    expect(renderSpecReport(await reportFor(await load('v2-enum-changes')))).toMatchInlineSnapshot(`
      "# Spec report: orders
      Orders API 1.0.0 → 2.0.0 · generated 2026-10-26T00:00:00.000Z · 4 findings (2 critical, 2 low)

      ## Critical

      ### critical · \`breaking-responses\` · operation \`getOrder\`
      \`getOrder\` can return \`cancelled\` in \`status\`. \`create_refund\`, \`get_order\` read it.
      - spec \`/paths/~1orders~1{orderId}/get/responses/200/content/application~1json/schema/properties/status/enum\`: enum-added: "cancelled"
      - config \`api-bindings.yaml\`: \`create_refund\` calls \`getOrder\`
      - config \`api-bindings.yaml\`: \`get_order\` calls \`getOrder\`
      Suggestion: In \`create_refund\`, \`get_order\`: accept \`cancelled\` in \`status\`.
      Related: \`dc8c2afd64ff1a68\`

      ### critical · \`breaking-responses\` · operation \`listOrders\`
      \`listOrders\` can return \`cancelled\` in \`orders[].status\`. \`list_orders\` reads it.
      - spec \`/paths/~1orders/get/responses/200/content/application~1json/schema/properties/orders/items/properties/status/enum\`: enum-added: "cancelled"
      - config \`api-bindings.yaml\`: \`list_orders\` calls \`listOrders\`
      Suggestion: In \`list_orders\`: accept \`cancelled\` in \`orders[].status\`.
      Related: \`8e92e210b97a9daf\`

      ## Low

      ### low · \`new-fields\` · operation \`listOrders\`
      Operation \`listOrders\` changed: \`orders[].status\` no longer returns "refunded".
      - spec \`/paths/~1orders/get/responses/200/content/application~1json/schema/properties/orders/items/properties/status/enum\`: enum value "refunded" removed
      - config \`api-bindings.yaml\`: \`list_orders\` calls \`listOrders\`
      Suggestion: Drop "refunded" from the \`orders[].status\` enum and description in \`list_orders\`.
      Related: \`bec2c76df9e924bc\`

      ### low · \`new-fields\` · operation \`getOrder\`
      Operation \`getOrder\` changed: \`status\` no longer returns "refunded".
      - spec \`/paths/~1orders~1{orderId}/get/responses/200/content/application~1json/schema/properties/status/enum\`: enum value "refunded" removed
      - config \`api-bindings.yaml\`: \`create_refund\` calls \`getOrder\`
      - config \`api-bindings.yaml\`: \`get_order\` calls \`getOrder\`
      Suggestion: Drop "refunded" from the \`status\` enum and description in \`create_refund\`, \`get_order\`.
      Related: \`8ea7fdd2fc433029\`
      "
    `);
  });
});
