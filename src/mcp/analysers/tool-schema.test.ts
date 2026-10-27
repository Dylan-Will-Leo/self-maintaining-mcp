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
