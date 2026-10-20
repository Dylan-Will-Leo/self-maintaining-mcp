import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { FixtureHooks } from '../fixture-hooks.js';

const ORDER_STATUSES = ['open', 'shipped', 'refunded'] as const;
const DEFAULT_PAGE_SIZE = 2;

type Order = { orderId: string; status: (typeof ORDER_STATUSES)[number]; totalCents: number; customer: string };

const initialOrders = (): Order[] => [
  { orderId: 'ord_1001', status: 'open', totalCents: 4999, customer: 'Fake Customer A' },
  { orderId: 'ord_1002', status: 'shipped', totalCents: 12000, customer: 'Fake Customer B' },
  { orderId: 'ord_1003', status: 'refunded', totalCents: 2500, customer: 'Fake Customer C' },
];

const ok = (structuredContent: Record<string, unknown>): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
  structuredContent,
});

const toolError = (text: string): CallToolResult => ({ content: [{ type: 'text', text }], isError: true });

const orderNotFound = (orderId: string) => toolError(`Order ${orderId} not found.`);

export function createServer(hooks: FixtureHooks = {}): McpServer {
  const orders = initialOrders();
  const server = new McpServer({ name: 'orders', version: '1.0.0' });
  const find = (orderId: string) => orders.find((order) => order.orderId === orderId);

  server.registerTool(
    'data',
    {
      description: 'Get one order by its id.',
      inputSchema: { orderId: z.string().min(1).describe('Order id, for example ord_1001') },
      annotations: { readOnlyHint: true },
    },
    ({ orderId }) => {
      hooks.beforeCall?.('data');
      const order = find(orderId);
      return order ? ok({ order }) : orderNotFound(orderId);
    },
  );

  server.registerTool(
    'list_orders',
    {
      description: 'List orders, optionally filtered by status. Returns one page at a time.',
      inputSchema: {
        status: z.enum(ORDER_STATUSES).optional(),
        limit: z.int().min(1).max(50).optional(),
        cursor: z.string().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    ({ status, limit = DEFAULT_PAGE_SIZE, cursor }) => {
      hooks.beforeCall?.('list_orders');
      const matching = orders.filter((order) => status === undefined || order.status === status);
      const start = cursor === undefined ? 0 : Number(cursor);
      if (!Number.isInteger(start) || start < 0 || start > matching.length) {
        return toolError(`Cursor ${cursor ?? ''} is not valid.`);
      }
      const end = start + limit;
      const page = matching.slice(start, end);
      return ok(end < matching.length ? { orders: page, nextCursor: String(end) } : { orders: page });
    },
  );

  server.registerTool(
    'fetch_orders',
    {
      description: 'Fetch orders from the store, filtered by status if given. Paginated.',
      inputSchema: {
        status: z.enum(ORDER_STATUSES).optional().describe('Only return orders with this status'),
        limit: z.int().min(1).max(50).optional().describe(`Page size, 1 to 50. Defaults to ${DEFAULT_PAGE_SIZE}`),
        cursor: z.string().optional().describe('nextCursor from the previous page'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ status, limit = DEFAULT_PAGE_SIZE, cursor }) => {
      hooks.beforeCall?.('fetch_orders');
      const matching = orders.filter((order) => status === undefined || order.status === status);
      const start = cursor === undefined ? 0 : Number(cursor);
      if (!Number.isInteger(start) || start < 0 || start > matching.length) {
        return toolError(`Cursor ${cursor ?? ''} is not valid.`);
      }
      const end = start + limit;
      const page = matching.slice(start, end);
      return ok(end < matching.length ? { orders: page, nextCursor: String(end) } : { orders: page });
    },
  );

  server.registerTool(
    'create_refund',
    {
      description: 'Refund part or all of an order. The amount cannot exceed the order total.',
      inputSchema: {
        orderId: z.string().min(1).describe('Order id, for example ord_1001'),
        amountCents: z.int().positive().describe('Amount to refund in cents'),
      },
    },
    ({ orderId, amountCents }) => {
      hooks.beforeCall?.('create_refund');
      const order = find(orderId);
      if (!order) return orderNotFound(orderId);
      if (amountCents > order.totalCents) {
        return toolError(`Refund of ${amountCents} cents exceeds the order total of ${order.totalCents} cents.`);
      }
      order.status = 'refunded';
      return ok({ refund: { orderId, amountCents } });
    },
  );

  server.registerTool(
    'delete_order',
    {
      description: 'Delete an order permanently.',
      inputSchema: { orderId: z.string().min(1).describe('Order id, for example ord_1001') },
      annotations: { destructiveHint: true },
    },
    ({ orderId }) => {
      hooks.beforeCall?.('delete_order');
      const index = orders.findIndex((order) => order.orderId === orderId);
      if (index === -1) return orderNotFound(orderId);
      orders.splice(index, 1);
      return ok({ deletedOrderId: orderId });
    },
  );

  return server;
}
