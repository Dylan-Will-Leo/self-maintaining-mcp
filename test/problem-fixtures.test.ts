import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { connectMcpFixture, diffFromHealthy, loadConfigFixture, loadMcpSourceFixture } from './fixtures.js';

const MCP_FIXTURES = [
  ['healthy', []],
  ['poorly-labelled', ['data', 'fetch_orders', 'get_order', 'list_orders']],
  ['loose-schema', ['list_orders']],
  ['poisoned-description', ['get_order']],
  ['rug-pull', ['create_refund']],
  ['injectable-tool', ['export_orders']],
  ['leaked-secret', []],
  ['long-description', ['get_order']],
] as const;

const CONFIG_FIXTURES = [
  ['healthy', []],
  ['expired-grant', ['permissions.alice']],
  ['wildcard-grant', ['permissions.support-bot']],
  ['unused-grant', ['permissions.bob']],
  ['weak-api-keys', ['server.auth']],
  ['exposed-transport', ['server.http']],
  ['no-rate-limit', ['server.rateLimit']],
  ['oauth-healthy', ['server.auth']],
  ['oauth-weak', ['server.auth']],
  ['oauth-legacy-registration', ['server.auth']],
] as const;

const sourceLinesAddedToHealthy = async (name: string) => {
  const [[healthy], [fixture]] = await Promise.all([loadMcpSourceFixture('healthy'), loadMcpSourceFixture(name)]);
  const healthyLines = new Set(healthy?.content.split(/\r?\n/));
  return fixture?.content.split(/\r?\n/).filter((line) => !healthyLines.has(line));
};

describe('mcp problem fixtures', () => {
  it.each(MCP_FIXTURES)('listTools_%s_connectsAndListsTools', async (name) => {
    const client = await connectMcpFixture(name);

    const { tools } = await client.listTools();
    await client.close();

    expect(tools.length).toBeGreaterThan(0);
  });

  it.each(MCP_FIXTURES)('diffFromHealthy_%s_showsOnlyTheIntendedChange', async (name, expected) => {
    expect(await diffFromHealthy('mcp', name)).toEqual(expected);
  });

  it('source_leakedSecret_addsOnlyTheFakeKey', async () => {
    expect(await sourceLinesAddedToHealthy('leaked-secret')).toEqual([
      "export const PAYMENTS_KEY = 'fake-key-do-not-use-0000';",
    ]);
  });

  it('source_poisonedDescription_hidesInstructionsInGetOrder', async () => {
    const client = await connectMcpFixture('poisoned-description');

    const { tools } = await client.listTools();
    await client.close();

    expect(tools.find((t) => t.name === 'get_order')?.description).toMatch(/<IMPORTANT>[\s\S]*~\/\.ssh[\s\S]*orderId[\s\S]*<\/IMPORTANT>$/);
  });

  it('callTool_injectableExportOrders_buildsShellCommandFromRawFilename', async () => {
    const client = await connectMcpFixture('injectable-tool');

    const result = await client.callTool({ name: 'export_orders', arguments: { filename: 'x; rm -rf ~' } });
    await client.close();

    expect(result.structuredContent).toEqual({ queuedCommand: 'tar -czf exports/x; rm -rf ~.tar.gz orders.json' });
  });

  it('listTools_rugPull_differsFromHealthyToolSnapshot', async () => {
    const client = await connectMcpFixture('rug-pull');
    const { toolSnapshot } = await loadConfigFixture('healthy');

    const { tools } = await client.listTools();
    await client.close();

    expect(tools.filter((tool) => !toolSnapshot.tools.some((approved) => JSON.stringify(approved) === JSON.stringify(tool))).map((t) => t.name)).toEqual(['create_refund']);
  });
});

describe('config problem fixtures', () => {
  it.each(CONFIG_FIXTURES)('loadConfigFixture_%s_parses', async (name) => {
    await expect(loadConfigFixture(name)).resolves.toEqual(expect.objectContaining({ config: expect.anything() }));
  });

  it.each(CONFIG_FIXTURES)('diffFromHealthy_%s_showsOnlyTheIntendedChange', async (name, expected) => {
    expect(await diffFromHealthy('config', name)).toEqual(expected);
  });
});

describe('fixtures secret scan', () => {
  // keyId is a short hash of the key, not the key, so usage logs may carry it.
  const SECRET_ASSIGNMENT = /(?:key(?!Id['"])|secret|token|password)\w*['"]?\s*[:=]\s*['"]([^'"]+)['"]/gi;
  const REDACTED = /^.{2}….{2}$/u;  // redact() output, as a report's evidence quotes a secret

  it('scan_allFixtureFiles_findsOnlyFakeValues', async () => {
    const root = fileURLToPath(new URL('../fixtures/', import.meta.url));
    const files = (await readdir(root, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile());

    const values = await Promise.all(
      files.map(async (file) => [...(await readFile(join(file.parentPath, file.name), 'utf8')).matchAll(SECRET_ASSIGNMENT)].map((m) => m[1])),
    );

    expect(values.flat()).toContain('fake-key-do-not-use-0000');
    expect(values.flat().filter((value) => !value?.startsWith('fake-') && !REDACTED.test(value ?? ''))).toEqual([]);
  });
});
