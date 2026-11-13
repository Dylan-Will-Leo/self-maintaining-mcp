import { describe, expect, it } from 'vitest';
import healthyTools from '../../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import { loadApiFixture, loadBindingsFixture } from '../../test/fixtures.js';
import { phase1SpecAnalysers } from './analysers/index.js';
import type { Finding } from './finding.js';
import { loadSpec } from './load-spec.js';
import { renderSpecReport } from './render-spec-report.js';
import { runSpecAgent } from './run-spec-agent.js';

const NOW = new Date('2026-10-26T00:00:00Z');

const runOn = async (after: string, bindingsFrom = 'v1') =>
  runSpecAgent(
    {
      server: 'orders',
      before: await loadSpec(await loadApiFixture('v1')),
      after: await loadSpec(await loadApiFixture(after)),
      observations: [],
      bindings: await loadBindingsFixture(bindingsFrom),
      tools: healthyTools.tools,
    },
    { analysers: phase1SpecAnalysers(), clock: () => NOW },
  );

const summaryOf = (findings: readonly Finding[]): string[] =>
  findings.map((f) => `${f.analyser} → ${f.target.name}, ${f.urgency}`).sort();

type Case = { readonly after: string; readonly bindingsFrom?: string; readonly expected: readonly string[] };

const MATRIX: readonly Case[] = [
  { after: 'v1', expected: [] },
  { after: 'v2-removed-endpoint', expected: ['removed-operations → deleteOrder, critical'] },
  { after: 'v2-required-field', expected: ['breaking-requests → createRefund, critical'] },
  {
    after: 'v2-removed-response-field',
    expected: ['breaking-responses → getOrder, critical', 'breaking-responses → listOrders, critical'],
  },
  {
    after: 'v2-changed-type',
    expected: ['breaking-responses → getOrder, critical', 'breaking-responses → listOrders, critical'],
  },
  {
    after: 'v2-enum-changes',
    expected: [
      'breaking-responses → getOrder, critical',
      'breaking-responses → listOrders, critical',
      'new-fields → getOrder, low',
      'new-fields → listOrders, low',
    ],
  },
  { after: 'v2-auth-changed', expected: ['auth-changes → getOrder, critical'] },
  { after: 'v2-deprecated-endpoint', expected: ['deprecated-operations → listOrders, high'] },
  { after: 'v2-renamed-operation', expected: ['renamed-operations → listOrders, critical'] },
  { after: 'v2-moved-operation', expected: ['renamed-operations → listOrders, critical'] },
  { after: 'v2-added-endpoint', expected: ['new-operations → cancelOrder, low'] },
  { after: 'v2-new-field', expected: ['new-fields → listOrders, low'] },
  { after: 'v2-unbound-change', bindingsFrom: 'v2-unbound-change', expected: ['breaking-requests → deleteOrder, medium'] },
];

describe('runSpecAgent end to end', () => {
  it.each(MATRIX)('runSpecAgent_eachFixture_yieldsExactlyItsFindings: $after', async ({ after, bindingsFrom, expected }) => {
    const report = await runOn(after, bindingsFrom);

    expect(summaryOf(report.findings)).toEqual([...expected].sort());
    expect(report.skipped).toEqual([]);
  });

  it('renderSpecReport_enumChanges_matchesTheDemoOutput', async () => {
    const report = await runOn('v2-enum-changes');

    expect(renderSpecReport(report)).toMatchInlineSnapshot(`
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
      Operation \`listOrders\` widened: \`status\` no longer returns "refunded".
      - spec \`/paths/~1orders/get/responses/200/content/application~1json/schema/properties/orders/items/properties/status/enum\`: enum value "refunded" removed
      - config \`api-bindings.yaml\`: \`list_orders\` calls \`listOrders\`
      Suggestion: Drop "refunded" from the \`status\` enum and description in \`list_orders\`.
      Related: \`bec2c76df9e924bc\`

      ### low · \`new-fields\` · operation \`getOrder\`
      Operation \`getOrder\` widened: \`status\` no longer returns "refunded".
      - spec \`/paths/~1orders~1{orderId}/get/responses/200/content/application~1json/schema/properties/status/enum\`: enum value "refunded" removed
      - config \`api-bindings.yaml\`: \`create_refund\` calls \`getOrder\`
      - config \`api-bindings.yaml\`: \`get_order\` calls \`getOrder\`
      Suggestion: Drop "refunded" from the \`status\` enum and description in \`create_refund\`, \`get_order\`.
      Related: \`8ea7fdd2fc433029\`
      "
    `);
  });
});
