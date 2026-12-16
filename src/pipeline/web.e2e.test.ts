import { type ChildProcessWithoutNullStreams, execFile, spawn } from 'node:child_process';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Demo, setUpDemo } from '../../test/demo-setup.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const BIN = join(ROOT, 'dist', 'bin.js');
const WINDOW = ['--since', '2026-09-01T00:00:00Z', '--until', '2026-09-30T23:59:59Z'];
const TIMEOUT_MS = 180_000;
const URL_LINE = /→ (http:\/\/127\.0\.0\.1:\d+\/\?token=[0-9a-f]+)/;

// Only PATH, plus SystemRoot on Windows, which Node child processes need to start.
const ENV = { PATH: process.env['PATH'] ?? '', ...(process.platform === 'win32' ? { SystemRoot: process.env['SystemRoot'] ?? '' } : {}) };

type Ui = { readonly child: ChildProcessWithoutNullStreams; readonly url: URL; readonly stderr: () => string };

function startUi(servers: string): Promise<Ui> {
  const child = spawn(process.execPath, [BIN, 'ui', '--servers', servers, '--port', '0'], { cwd: ROOT, env: ENV });
  let stderr = '';
  return new Promise((resolve, reject) => {
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
      const match = URL_LINE.exec(stderr);
      if (match?.[1] !== undefined) resolve({ child, url: new URL(match[1]), stderr: () => stderr });
    });
    child.once('exit', (code) => {
      reject(new Error(`ui exited ${String(code)} before printing its URL:\n${stderr}`));
    });
  });
}

// Reads the job's server-sent events until done, and returns the job it ends with.
async function doneJob(response: Response): Promise<{ readonly exitCode: number; readonly result: { readonly reports: { readonly json: string } } }> {
  if (response.body === null) throw new Error('no event stream');
  const decoder = new TextDecoder();
  let text = '';
  for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
    text += decoder.decode(chunk, { stream: true });
    const done = /event: done\ndata: (.*)\n\n/.exec(text);
    if (done?.[1] !== undefined) return JSON.parse(done[1]) as Awaited<ReturnType<typeof doneJob>>;
  }
  throw new Error(`the stream ended without done:\n${text}`);
}

const withoutGeneratedAt = (json: string): unknown => ({ ...(JSON.parse(json) as Record<string, unknown>), generatedAt: undefined });

describe('the web UI, from the built binary', () => {
  const folders: string[] = [];
  let page: Demo;
  let cli: Demo;
  let ui: Ui | undefined;

  beforeAll(async () => {
    await access(BIN).catch((error: unknown) => {
      throw new Error(`${BIN} is missing: run npm run build first`, { cause: error });
    });
    const [pageOut, cliOut] = await Promise.all([mkdtemp(join(tmpdir(), 'web-demo-')), mkdtemp(join(tmpdir(), 'cli-demo-'))]);
    folders.push(pageOut, cliOut);
    [page, cli] = await Promise.all([setUpDemo(pageOut), setUpDemo(cliOut)]);
    ui = await startUi(dirname(page.server));
  }, TIMEOUT_MS);

  afterAll(async () => {
    const child = ui?.child;
    if (child !== undefined && child.exitCode === null) {
      const exited = new Promise((resolve) => child.once('exit', resolve));
      child.kill();
      await exited;
    }
    await Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true })));
  }, TIMEOUT_MS);

  it(
    'ui_adaptJobFromThePage_writesTheSameReportAsTheCli',
    async () => {
      if (ui === undefined) throw new Error('the web UI did not start');
      const home = await fetch(ui.url);
      const cookie = home.headers.get('set-cookie')?.split(';')[0] ?? '';
      const headers = { cookie, origin: ui.url.origin, 'content-type': 'application/json' };
      const argv = (server: string) => ['adapt', '--server', server, ...WINDOW, '--rules-only'];

      const started = await fetch(new URL('/api/jobs', ui.url), { method: 'POST', headers, body: JSON.stringify({ argv: argv(page.server) }) });
      const { id } = (await started.json()) as { readonly id: string };
      const job = await doneJob(await fetch(new URL(`/api/jobs/${id}/events`, ui.url), { headers }));
      const reportPage = await fetch(new URL(`/servers/orders/reports/${basename(job.result.reports.json)}`, ui.url), { headers });
      await promisify(execFile)(process.execPath, [BIN, ...argv(cli.server)], { cwd: ROOT, env: ENV, timeout: TIMEOUT_MS });

      expect(home.status).toBe(200);
      expect(await home.text()).toContain('href="/servers/orders"');
      expect(started.status).toBe(201);
      expect(job.exitCode).toBe(0);
      expect(reportPage.status).toBe(200);
      expect(await reportPage.text()).toContain('<span class="command-name">adapt</span> · orders · 2026-09-01 → 2026-09-30');
      const [fromPage, fromCli] = await Promise.all([readFile(job.result.reports.json, 'utf8'), readFile(join(cli.server, 'reports', basename(job.result.reports.json)), 'utf8')]);
      expect(withoutGeneratedAt(fromPage)).toEqual(withoutGeneratedAt(fromCli));
    },
    TIMEOUT_MS,
  );

  it('ui_requestWithoutTheToken_is403', async () => {
    if (ui === undefined) throw new Error('the web UI did not start');

    expect((await fetch(new URL('/', ui.url.origin))).status).toBe(403);
  });
});
