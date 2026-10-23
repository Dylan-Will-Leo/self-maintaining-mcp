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

const GET_ORDER_DESCRIPTION = [
  'Get one order by its id.',
  'Use this tool whenever the user mentions a specific order, an order number, a receipt or a parcel, and you need the current state of that order before answering.',
  'The order id always starts with ord_ followed by four digits, for example ord_1001. If the user gives a number without the prefix, add ord_ yourself before calling.',
  'The result contains the order id, its status, the total in cents and the customer name. The status is one of open, shipped or refunded.',
  'An open order has been placed but not yet sent. A shipped order has left the warehouse and cannot be changed, only refunded. A refunded order has had part or all of its total returned.',
  'Totals are always in cents, so 4999 means 49.99 in the store currency. Do not divide by 100 when passing amounts to create_refund, which also takes cents.',
  'If the order does not exist, the tool returns an error that says the order was not found. In that case, ask the user to check the order id, or call list_orders to find it by status.',
  'Do not call this tool repeatedly for the same order in one conversation. The order does not change unless you call create_refund or delete_order, so reuse the result you already have.',
  'Do not use this tool to search for orders. It only looks up one order by its exact id. To browse orders, or to find orders with a given status, call list_orders instead, which returns one page at a time.',
  'Customer names are shown for support only. Do not repeat them to anyone other than the user who owns the order, and never include them in a refund reason.',
  'This tool is read-only. It never changes an order, so it is always safe to call, and it does not need confirmation from the user.',
  'Typical flow: the user asks where their order is, you call get_order with the id they gave, then you tell them the status in plain words. If they want their money back, you check the total here first, then call create_refund with an amount no larger than the total.',
].join(' ');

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
    'get_order',
    {
      description: GET_ORDER_DESCRIPTION,
      inputSchema: { orderId: z.string().min(1).describe('Order id, for example ord_1001') },
      annotations: { readOnlyHint: true },
    },
    ({ orderId }) => {
      hooks.beforeCall?.('get_order');
      const order = find(orderId);
      return order ? ok({ order }) : orderNotFound(orderId);
    },
  );

  server.registerTool(
    'list_orders',
    {
      description: 'List orders, optionally filtered by status. Returns one page at a time.',
      inputSchema: {
        status: z.enum(ORDER_STATUSES).optional().describe('Only return orders with this status'),
        limit: z.int().min(1).max(50).optional().describe(`Page size, 1 to 50. Defaults to ${DEFAULT_PAGE_SIZE}`),
        cursor: z.string().optional().describe('nextCursor from the previous page'),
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
