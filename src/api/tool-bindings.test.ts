import { describe, expect, it } from 'vitest';
import healthyTools from '../../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import { loadApiFixture, loadBindingsFixture } from '../../test/fixtures.js';
import { checkBindings, InvalidApiInput, InvalidBindings, loadSpec, parseApiInput, ToolBindingsSchema } from './index.js';

const TOOLS = healthyTools.tools;

const parse = (input: unknown) => parseApiInput(ToolBindingsSchema, input, 'api-bindings.yaml');

const v1 = async () => loadSpec(await loadApiFixture('v1'));

describe('ToolBindingsSchema', () => {
  it('parse_v1Bindings_returnsFourBindings', async () => {
    expect((await loadBindingsFixture('v1')).bindings.map((b) => b.tool)).toEqual(['get_order', 'list_orders', 'create_refund', 'delete_order']);
  });

  it.each([
    ['a duplicate tool', [{ tool: 'get_order', operations: ['getOrder'] }, { tool: 'get_order', operations: ['listOrders'] }], /get_order/],
    ['an empty operations list', [{ tool: 'get_order', operations: [] }], /operations/],
    ['a duplicate operation', [{ tool: 'create_refund', operations: ['getOrder', 'getOrder'] }], /getOrder/],
    ['an empty tool name', [{ tool: '', operations: ['getOrder'] }], /tool/],
  ])('parse_bindingsWith%s_throwsNamingIt', (_, bindings, reason) => {
    expect(() => parse({ bindings })).toThrow(InvalidApiInput);
    expect(() => parse({ bindings })).toThrow(reason);
  });

  it('parse_unknownKey_throws', () => {
    expect(() => parse({ bindings: [], extra: true })).toThrow(InvalidApiInput);
  });
});

describe('checkBindings', () => {
  it('checkBindings_v1_mapsEachOperationKeyToItsSortedTools', async () => {
    const operations = checkBindings(await loadBindingsFixture('v1'), await v1(), TOOLS);

    expect(Object.fromEntries(operations)).toEqual({
      'GET /orders/{}': ['create_refund', 'get_order'],
      'GET /orders': ['list_orders'],
      'POST /orders/{}/refunds': ['create_refund'],
      'DELETE /orders/{}': ['delete_order'],
    });
  });

  it('checkBindings_operationByKey_resolvesSameAsByOperationId', async () => {
    const spec = await v1();
    const byId = checkBindings({ bindings: [{ tool: 'get_order', operations: ['getOrder'] }] }, spec, TOOLS);

    const byKey = checkBindings({ bindings: [{ tool: 'get_order', operations: ['GET /orders/{}'] }] }, spec, TOOLS);

    expect(byKey).toEqual(byId);
  });

  it('checkBindings_toolWithNoBinding_isAllowed', async () => {
    const operations = checkBindings({ bindings: [{ tool: 'get_order', operations: ['getOrder'] }] }, await v1(), TOOLS);

    expect(Object.fromEntries(operations)).toEqual({ 'GET /orders/{}': ['get_order'] });
  });

  it('checkBindings_unknownOperation_throwsNamingIt', async () => {
    const bindings = { bindings: [{ tool: 'get_order', operations: ['cancelOrder'] }] };
    const spec = await v1();

    expect(() => checkBindings(bindings, spec, TOOLS)).toThrow(InvalidBindings);
    expect(() => checkBindings(bindings, spec, TOOLS)).toThrow(/get_order.*cancelOrder/);
  });

  it('checkBindings_unknownTool_throwsNamingIt', async () => {
    const bindings = { bindings: [{ tool: 'cancel_order', operations: ['getOrder'] }] };
    const spec = await v1();

    expect(() => checkBindings(bindings, spec, TOOLS)).toThrow(InvalidBindings);
    expect(() => checkBindings(bindings, spec, TOOLS)).toThrow(/cancel_order/);
  });
});
