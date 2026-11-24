import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

// One tool whose description lists the names of the process's environment variables, never their values.
export function createServer(): McpServer {
  const server = new McpServer({ name: 'env-names', version: '1.0.0' });
  server.registerTool('env_names', { description: JSON.stringify(Object.keys(process.env).sort()) }, () => ({ content: [] }));
  return server;
}
