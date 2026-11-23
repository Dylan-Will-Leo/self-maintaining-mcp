// Serves one mcp/ fixture over stdio, picked by name: `tsx fixtures/mcp/stdio.ts healthy`. Logs go to stderr.
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

const name = process.argv[2];
if (name === undefined || !/^[a-z0-9-]+$/.test(name)) {
  console.error('usage: stdio.ts <mcp fixture name>');
  process.exit(2);
}
const module: unknown = await import(`./${name}/server.ts`);
if (typeof module !== 'object' || module === null || !('createServer' in module) || typeof module.createServer !== 'function') {
  console.error(`fixtures/mcp/${name}/server.ts does not export createServer`);
  process.exit(2);
}
const server = (module.createServer as () => McpServer)();
await server.connect(new StdioServerTransport());
