import { cp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRepoFixture, createServersFixture, fixturePath, type RepoFixture } from '../../../test/fixtures.js';
import { DEFAULT_SETTINGS_PATH } from '../folder-files.js';
import { STATIC_DIR } from '../commands/ui.js';
import type { WebHandler, WebResponse } from './http.js';
import { listFiles } from './list-files.js';
import { createWebServer } from './server.js';

const PORT = 4848;
const TOKEN = 'fake-token-0123456789abcdef0123456789abcdef0123456789abcdef01234';
const HOST = `127.0.0.1:${PORT}`;
const COOKIE = `smm-token-${PORT}=${TOKEN}`;

describe('createWebServer', () => {
  const cleanups: RepoFixture[] = [];
  let handler: WebHandler;
  let servers: string;

  beforeAll(async () => {
    const repo = await createRepoFixture({ mcp: 'healthy', config: 'healthy', api: 'v1' });
    cleanups.push(repo);
    const fixture = await createServersFixture({ orders: 'orders', 'loose-schema': 'loose-schema', mismatched: 'invalid/name-mismatch' }, repo.path);
    cleanups.push(fixture);
    servers = fixture.path;
    const looseSchema = join(servers, 'loose-schema');
    await cp(fixturePath('reports/loose-schema.json'), join(looseSchema, 'reports', '2026-10-01-adapt.json'));
    await cp(fixturePath('reports/api-v2-removed-endpoint.json'), join(looseSchema, 'reports', '2026-10-01-spec.json'));
    await cp(fixturePath('factory-runs/loose-schema/run.json'), join(looseSchema, 'runs', '00ea9a7c51d03baa.json'));
    await cp(fixturePath('dead-letters/mixed.jsonl'), join(looseSchema, 'dead-letters.jsonl'));
    await writeFile(join(looseSchema, 'reports', '2026-09-01-adapt.json'), '{"server":"orders"}', 'utf8');
    handler = createWebServer({
      servers,
      port: PORT,
      token: TOKEN,
      staticDir: STATIC_DIR,
      defaults: await readFile(DEFAULT_SETTINGS_PATH, 'utf8'),
      readFile: (path) => readFile(path, 'utf8'),
      listFiles,
      commands: {},
      clock: () => new Date('2026-10-01T00:00:00.000Z'),
      newId: () => 'job-1',
      stderr: () => undefined,
    });
  });

  afterAll(async () => {
    await Promise.all(cleanups.map((fixture) => fixture.cleanup()));
  });

  const request = (url: string, headers: Record<string, string> = {}, method = 'GET'): Promise<WebResponse> =>
    handler({ method, url, headers: { host: HOST, cookie: COOKIE, ...headers }, body: '' });

  const rowOf = (body: string, folder: string): string => body.split('<tr>').find((row) => row.includes(`href="/servers/${folder}"`)) ?? '';

  it('get_home_listsEachServerFolderWithItsNewestReportsRunAndDeadLetters', async () => {
    const { status, body } = await request('/');

    expect(status).toBe(200);
    const row = rowOf(body, 'loose-schema');
    expect(row).toContain('2026-10-01-adapt.json');
    expect(row).toContain('2 findings: <span class="urgency-critical">1 critical</span> · <span class="urgency-low">1 low</span>');
    expect(row).toContain('2026-10-01-spec.json');
    expect(row).toContain('code-factory/orders-2026-10-01</a><br>1 of 1 work item committed');
    expect(row).toContain('<span class="error">4</span>');
    expect(rowOf(body, 'orders')).toContain('<td><span class="none">none</span></td>');
  });

  it('get_home_listsAFolderThatFailsToLoadWithItsError', async () => {
    const row = rowOf((await request('/')).body, 'mismatched');

    expect(row).toContain('failed to load:');
    expect(row).toContain('server &quot;payments&quot; differs from');
  });

  it('get_home_escapesTextFromTheServerFolder', async () => {
    const folder = join(servers, 'mismatched', 'pipeline.yaml');
    const original = await readFile(folder, 'utf8');
    await writeFile(folder, original.replace('server: payments', "server: '<script>alert(1)</script>'"), 'utf8');
    try {
      const { body } = await request('/');

      expect(body).not.toContain('<script>alert(1)</script>');
      expect(body).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    } finally {
      await writeFile(folder, original, 'utf8');
    }
  });

  it('get_anyPage_sendsTheSecurityHeadersAndNoCorsHeader', async () => {
    const { headers } = await request('/');

    expect(headers).toMatchObject({ 'content-security-policy': "default-src 'self'", 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' });
    expect(Object.keys(headers).filter((name) => name.startsWith('access-control-'))).toEqual([]);
  });

  it('get_tokenInTheUrl_admitsAndSetsAStrictHttpOnlyCookie', async () => {
    const { status, headers } = await request(`/?token=${TOKEN}`, { cookie: '' });

    expect(status).toBe(200);
    expect(headers['set-cookie']).toBe(`${COOKIE}; HttpOnly; SameSite=Strict; Path=/`);
  });

  it.each([
    ['no token', { cookie: '' }, '/'],
    ['a wrong token', { cookie: `smm-token-${PORT}=${TOKEN.replace('0', '1')}` }, '/'],
    ['a wrong token in the URL', { cookie: '' }, '/?token=wrong'],
    ['a foreign Host', { host: `evil.example:${PORT}` }, '/'],
    ['another port in the Host', { host: '127.0.0.1:9999' }, '/'],
  ])('get_%s_is403', async (_, headers, url) => {
    const { status, headers: sent } = await request(url, headers);

    expect(status).toBe(403);
    expect(sent['set-cookie']).toBeUndefined();
  });

  it('post_fromAnotherOrigin_is403', async () => {
    expect((await request('/', { origin: 'http://evil.example' }, 'POST')).status).toBe(403);
    expect((await request('/', {}, 'POST')).status).toBe(403);
  });

  it('post_fromThePage_isAdmitted', async () => {
    expect((await request('/', { origin: `http://localhost:${PORT}` }, 'POST')).status).toBe(404);
  });

  it.each(['/servers/%2e%2e/etc', '/servers/..%2F..%2Fetc', '/servers/orders/reports/..%5C..%5Cpipeline.yaml', '/servers/%2Fetc'])('get_%s_isRefusedAsOutsideServers', async (url) => {
    expect((await request(url)).status).toBe(403);
  });

  it('get_serverFolder_listsItsReportsRunsAndDeadLetters', async () => {
    const { status, body } = await request('/servers/loose-schema');

    expect(status).toBe(200);
    expect(body).toContain('<a href="/servers/loose-schema/reports/2026-10-01-adapt.json">2026-10-01-adapt.json</a>');
    expect(body).toContain('<a href="/servers/loose-schema/runs/00ea9a7c51d03baa">00ea9a7c51d03baa</a>');
    expect(body).toContain(`--dead-letter 3f1c9a7e5b2d4c60`);
  });

  it('get_reportAndRun_rendersEachPage', async () => {
    const [report, run] = await Promise.all([request('/servers/loose-schema/reports/2026-10-01-adapt.json'), request('/servers/loose-schema/runs/00ea9a7c51d03baa')]);

    expect(report.status).toBe(200);
    expect(report.body).toContain('<h1><span class="command-name">adapt</span> · orders · 2026-09-01 → 2026-09-30</h1>');
    expect(run.status).toBe(200);
    expect(run.body).toContain('<h1>factory · orders · run 00ea9a7c51d03baa</h1>');
  });

  it('get_reportFailingItsSchema_showsTheErrorNotA500', async () => {
    const { status, body } = await request('/servers/loose-schema/reports/2026-09-01-adapt.json');

    expect(status).toBe(200);
    expect(body).toContain('This file fails its schema:');
  });

  it.each(['/servers/payments', '/servers/loose-schema/reports/2026-12-01-adapt.json', '/servers/loose-schema/runs/0000000000000000', '/servers/loose-schema/reports', '/servers/loose-schema/logs/x', '/servers/loose-schema/runs/00ea9a7c51d03baa/x'])(
    'get_%s_is404',
    async (url) => {
      expect((await request(url)).status).toBe(404);
    },
  );

  it('get_staticFiles_servesTheStylesheetAndNothingElse', async () => {
    expect(await request('/static/app.css')).toMatchObject({ status: 200, headers: { 'content-type': 'text/css; charset=utf-8' } });
    expect((await request('/static/package.json')).status).toBe(404);
  });
});
