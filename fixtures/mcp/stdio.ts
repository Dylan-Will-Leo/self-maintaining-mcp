// Serves an mcp/ fixture over stdio, picked by name, or a fixture repo's server by its path from the working directory:
// `tsx fixtures/mcp/stdio.ts healthy` or `tsx <root>/fixtures/mcp/stdio.ts src/server.ts`. Logs go to stderr.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

const name = process.argv[2];
if (name === undefined || !/^[a-z0-9-]+$|\.ts$/.test(name)) {
  console.error('usage: stdio.ts <mcp fixture name | path to server.ts>');
  process.exit(2);
}
const module: unknown = await import(name.endsWith('.ts') ? pathToFileURL(resolve(name)).href : `./${name}/server.ts`);
if (typeof module !== 'object' || module === null || !('createServer' in module) || typeof module.createServer !== 'function') {
  console.error(`${name} does not export createServer`);
  process.exit(2);
}
const server = (module.createServer as () => McpServer)();
await server.connect(new StdioServerTransport());
