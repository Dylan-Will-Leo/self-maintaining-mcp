import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js';

// registerTool takes zod shapes, which never emit $ref, so this server lists raw JSON Schema 2020-12 input schemas.
const ORDER = { type: 'object', properties: { orderId: { type: 'string', description: 'Order id, for example ord_1001' } }, required: ['orderId'] };

const TOOLS: Tool[] = [
  {
    name: 'get_order',
    description: 'Get one order.',
    inputSchema: {
      type: 'object',
      $defs: { Order: ORDER },
      properties: {
        order: { $ref: '#/$defs/Order', description: 'The order to get' },
        filter: { allOf: [{ $ref: '#/$defs/Order' }, { required: ['orderId'] }], description: 'Only an order matching this' },
      },
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'update_order',
    description: 'Change an order.',
    inputSchema: {
      type: 'object',
      $defs: { Order: ORDER, Parent: { $ref: '#/$defs/Grandparent' }, Grandparent: { $ref: '#/$defs/Parent' } },
      properties: {
        order: { $ref: '#/$defs/Order', description: 'The order to change' },
        address: { $ref: '#/$defs/Address', description: 'The new delivery address' },
        parent: { $ref: '#/$defs/Parent', description: 'The order this one splits from' },
      },
    },
  },
];

export function createServer(): McpServer {
  const server = new McpServer({ name: 'orders', version: '1.0.0' }, { capabilities: { tools: {} } });
  server.server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: TOOLS }));
  return server;
}
