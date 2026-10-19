import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import expectedTools from '../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import { connectMcpFixture, loadConfigFixture, loadMcpSourceFixture } from './fixtures.js';

let client: Client | undefined;

afterEach(async () => {
  await client?.close();
  client = undefined;
  vi.restoreAllMocks();
});

const connectHealthy = async () => {
  client = await connectMcpFixture('healthy');
  return client;
};

describe('mcp/healthy', () => {
  it('listTools_healthy_matchesExpectedTools', async () => {
    const healthy = await connectHealthy();

    expect(await healthy.listTools()).toEqual(expectedTools);
  });

  it('listTools_healthy_matchesConfigToolSnapshot', async () => {
    const healthy = await connectHealthy();
    const { toolSnapshot } = await loadConfigFixture('healthy');

    expect((await healthy.listTools()).tools).toEqual(toolSnapshot.tools);
  });

  it.each([
    ['get_order', { orderId: 'ord_1001' }, { order: expect.objectContaining({ orderId: 'ord_1001' }) }],
    ['list_orders', { status: 'open' }, { orders: [expect.objectContaining({ orderId: 'ord_1001' })] }],
    ['create_refund', { orderId: 'ord_1002', amountCents: 500 }, { refund: { orderId: 'ord_1002', amountCents: 500 } }],
    ['delete_order', { orderId: 'ord_1003' }, { deletedOrderId: 'ord_1003' }],
  ])('callTool_%s_validCall_returnsStructuredContent', async (name, args, structuredContent) => {
    const healthy = await connectHealthy();

    const result = await healthy.callTool({ name, arguments: args });

    expect(result).toEqual(expect.objectContaining({ structuredContent }));
    expect(result.isError).toBeUndefined();
  });

  it('callTool_listOrdersPaged_followsNextCursor', async () => {
    const healthy = await connectHealthy();

    const first = await healthy.callTool({ name: 'list_orders', arguments: { limit: 2 } });
    const second = await healthy.callTool({ name: 'list_orders', arguments: { limit: 2, cursor: '2' } });

    expect(first.structuredContent).toEqual(expect.objectContaining({ nextCursor: '2' }));
    expect(second.structuredContent).toEqual({ orders: [expect.objectContaining({ orderId: 'ord_1003' })] });
  });

  it.each([
    ['get_order', { orderId: 'ord_9999' }],
    ['create_refund', { orderId: 'ord_9999', amountCents: 100 }],
    ['delete_order', { orderId: 'ord_9999' }],
  ])('callTool_%s_unknownOrder_returnsIsError', async (name, args) => {
    const healthy = await connectHealthy();

    expect(await healthy.callTool({ name, arguments: args })).toEqual({
      content: [{ type: 'text', text: 'Order ord_9999 not found.' }],
      isError: true,
    });
  });

  it('callTool_createRefundAboveTotal_returnsIsError', async () => {
    const healthy = await connectHealthy();

    const result = await healthy.callTool({ name: 'create_refund', arguments: { orderId: 'ord_1001', amountCents: 5000 } });

    expect(result.isError).toBe(true);
  });

  it.each([
    ['get_order', {}],
    ['list_orders', { status: 'lost' }],
    ['list_orders', { limit: 0 }],
    ['create_refund', { orderId: 'ord_1001', amountCents: -1 }],
    ['delete_order', { orderId: 42 }],
  ])('callTool_%s_invalidArguments_returnsValidationError', async (name, args) => {
    const healthy = await connectHealthy();

    const result = await healthy.callTool({ name, arguments: args });

    expect(result).toEqual(
      expect.objectContaining({ isError: true, content: [expect.objectContaining({ text: expect.stringContaining('Input validation error') })] }),
    );
  });

  it('createServer_beforeCallHook_receivesToolName', async () => {
    const beforeCall = vi.fn();
    client = await connectMcpFixture('healthy', { beforeCall });

    await client.callTool({ name: 'get_order', arguments: { orderId: 'ord_1001' } });

    expect(beforeCall).toHaveBeenCalledWith('get_order');
  });

  it('session_healthy_neverWritesToStdout', async () => {
    const write = vi.spyOn(process.stdout, 'write');
    const healthy = await connectHealthy();

    await healthy.listTools();
    await healthy.callTool({ name: 'get_order', arguments: { orderId: 'ord_9999' } });

    expect(write).not.toHaveBeenCalled();
  });
});

describe('loadMcpSourceFixture', () => {
  it('loadMcpSourceFixture_healthy_returnsServerSource', async () => {
    const source = await loadMcpSourceFixture('healthy');

    expect(source).toEqual([{ path: 'fixtures/mcp/healthy/server.ts', content: expect.stringContaining('createServer') }]);
  });
});
