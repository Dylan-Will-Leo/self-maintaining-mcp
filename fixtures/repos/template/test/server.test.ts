import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { expect, it } from 'vitest';
import { createServer } from '../src/server.js';

it('listTools_server_everyToolHasADescription', async () => {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await Promise.all([createServer().connect(serverTransport), client.connect(clientTransport)]);

  const { tools } = await client.listTools();

  expect(tools.length).toBeGreaterThan(0);
  expect(tools.filter((tool) => (tool.description ?? '') === '')).toEqual([]);
  await client.close();
});
