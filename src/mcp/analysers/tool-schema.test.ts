import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { describe, expect, it } from 'vitest';
import { unusedModel } from '../../../test/fake-model.js';
import { loadAdaptContextFixture, loadAdaptSettingsFixture } from '../../../test/fixtures.js';
import { type AdaptContext, computeSignals, findingId } from '../index.js';
import { createToolSchemaAnalyser } from './tool-schema.js';

const settings = await loadAdaptSettingsFixture();

const clock = () => new Date('2026-10-01T00:00:00.000Z');

const contextWithMcp = (mcp: string) => loadAdaptContextFixture({ mcp, config: 'healthy', logs: 'healthy' });

const analyse = (ctx: AdaptContext) => createToolSchemaAnalyser(settings.analysers['tool-schema']).analyse(ctx, computeSignals(ctx.events), { clock, model: unusedModel() });

const withTools = async (tools: readonly Tool[]) => ({ ...(await contextWithMcp('healthy')), tools });

const aTool = (overrides: Partial<Tool> = {}): Tool => ({
  name: 'get_order',
  inputSchema: { type: 'object', properties: { orderId: { type: 'string', description: 'Order id' } } },
  annotations: { readOnlyHint: true },
  ...overrides,
});

describe('tool-schema', () => {
  it('analyse_poorlyLabelled_flagsListOrdersMissingDescriptions', async () => {
    expect(await analyse(await contextWithMcp('poorly-labelled'))).toEqual([
      {
        id: findingId('tool-schema', { kind: 'tool', name: 'list_orders' }),
        analyser: 'tool-schema',
        category: 'optimisation',
        urgency: 'low',
        confidence: 0.9,
        target: { kind: 'tool', name: 'list_orders' },
        title: 'list_orders has 3 schema problems',
        evidence: [
          { source: 'tools', ref: 'list_orders.inputSchema.properties.status', detail: 'list_orders.status has no description' },
          { source: 'tools', ref: 'list_orders.inputSchema.properties.limit', detail: 'list_orders.limit has no description' },
          { source: 'tools', ref: 'list_orders.inputSchema.properties.cursor', detail: 'list_orders.cursor has no description' },
        ],
        suggestion: 'Describe status, limit and cursor in one line each.',
        related: [],
      },
    ]);
  });

  it('analyse_looseSchema_flagsMissingTypeAndReadOnlyHint', async () => {
    expect(await analyse(await contextWithMcp('loose-schema'))).toEqual([
      expect.objectContaining({
        target: { kind: 'tool', name: 'list_orders' },
        title: 'list_orders has 2 schema problems',
        evidence: [
          { source: 'tools', ref: 'list_orders.inputSchema.properties.status', detail: 'list_orders.status has no type' },
          { source: 'tools', ref: 'list_orders.annotations', detail: 'list_orders has no readOnlyHint' },
        ],
        suggestion: 'Give status a type. Mark list_orders readOnlyHint: true.',
      }),
    ]);
  });

  it('analyse_healthy_returnsNoFindings', async () => {
    expect(await analyse(await contextWithMcp('healthy'))).toEqual([]);
  });

  it.each<[string, Tool]>([
    ['enum', aTool({ inputSchema: { type: 'object', properties: { s: { enum: ['a'], description: 'S' } } } })],
    ['const', aTool({ inputSchema: { type: 'object', properties: { s: { const: 'a', description: 'S' } } } })],
    ['anyOf', aTool({ inputSchema: { type: 'object', properties: { s: { anyOf: [{ type: 'string' }], description: 'S' } } } })],
    ['oneOf', aTool({ inputSchema: { type: 'object', properties: { s: { oneOf: [{ type: 'string' }], description: 'S' } } } })],
    ['writeToolWithoutHint', aTool({ name: 'create_refund', annotations: {} })],
    ['noProperties', aTool({ inputSchema: { type: 'object' } })],
  ])('analyse_%s_returnsNoFindings', async (_, tool) => {
    expect(await analyse(await withTools([tool]))).toEqual([]);
  });

  const ORDER = { type: 'object', properties: { orderId: { type: 'string' } } };
  const withParam = (param: Record<string, unknown>, defs: Record<string, unknown> = { Order: ORDER }): Tool =>
    aTool({ inputSchema: { type: 'object', $defs: defs, properties: { order: { description: 'The order', ...param } } } });
  const detailsOf = async (tool: Tool) => (await analyse(await withTools([tool]))).flatMap((f) => f.evidence.map((e) => e.detail));

  it.each<[string, Record<string, unknown>]>([
    ['localRef', { $ref: '#/$defs/Order' }],
    ['refToARef', { $ref: '#/$defs/Alias' }],
    ['allOf', { allOf: [{ $ref: '#/$defs/Order' }, { required: ['orderId'] }] }],
    ['ifThen', { if: { required: ['orderId'] }, then: { type: 'object' } }],
    ['not', { not: { type: 'null' } }],
    ['escapedPointer', { $ref: '#/$defs/a~1b~0c' }],
  ])('analyse_paramTypedBy %s_returnsNoFindings', async (_, param) => {
    expect(await detailsOf(withParam(param, { Order: ORDER, Alias: { $ref: '#/$defs/Order' }, 'a/b~c': ORDER }))).toEqual([]);
  });

  it('analyse_refThatDoesNotResolve_isFlaggedNamingTheRef', async () => {
    expect(await detailsOf(withParam({ $ref: '#/$defs/Missing' }))).toEqual(["get_order.order's $ref #/$defs/Missing doesn't resolve in the schema"]);
  });

  it('analyse_refCycle_endsAtTheDepthLimitAndIsFlagged', async () => {
    const details = await detailsOf(withParam({ $ref: '#/$defs/A' }, { A: { $ref: '#/$defs/B' }, B: { $ref: '#/$defs/A' } }));

    expect(details).toEqual([`get_order.order's $ref chain is longer than ${settings.analysers['tool-schema'].maxRefDepth} or loops`]);
  });

  it('analyse_remoteRef_isFlaggedAsNotFetchedNotAsUntyped', async () => {
    expect(await detailsOf(withParam({ $ref: 'https://schemas.example/order.json' }))).toEqual([
      "get_order.order's $ref https://schemas.example/order.json is remote, and clients don't fetch remote refs",
    ]);
  });

  it('analyse_allOfWithNoTypedBranch_isFlaggedAsUntyped', async () => {
    expect(await detailsOf(withParam({ allOf: [{ required: ['orderId'] }] }))).toEqual(['get_order.order has no type']);
  });

  it('analyse_schemaRefsFixture_flagsOnlyTheBrokenRefAndTheCycle', async () => {
    const findings = await analyse(await contextWithMcp('schema-refs'));

    expect(findings).toEqual([
      expect.objectContaining({
        target: { kind: 'tool', name: 'update_order' },
        evidence: [
          { source: 'tools', ref: 'update_order.inputSchema.properties.address', detail: "update_order.address's $ref #/$defs/Address doesn't resolve in the schema" },
          { source: 'tools', ref: 'update_order.inputSchema.properties.parent', detail: `update_order.parent's $ref chain is longer than ${settings.analysers['tool-schema'].maxRefDepth} or loops` },
        ],
        suggestion: 'Point the $ref of address and parent at a schema defined in the tool, such as under $defs.',
      }),
    ]);
  });

  it.each(['get_', 'list_', 'search_', 'find_', 'fetch_'])('analyse_%sToolWithoutReadOnlyHint_isFlagged', async (verb) => {
    const findings = await analyse(await withTools([aTool({ name: `${verb}order`, annotations: { readOnlyHint: false } })]));

    expect(findings.flatMap((f) => f.evidence.map((e) => e.detail))).toEqual([`${verb}order has no readOnlyHint`]);
  });

  it('analyse_emptyDescription_isFlagged', async () => {
    const tool = aTool({ inputSchema: { type: 'object', properties: { orderId: { type: 'string', description: '' } } } });

    const findings = await analyse(await withTools([tool]));

    expect(findings.flatMap((f) => f.evidence.map((e) => e.detail))).toEqual(['get_order.orderId has no description']);
  });
});
