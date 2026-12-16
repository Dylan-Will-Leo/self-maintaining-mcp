import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRepoFixture, createServersFixture, type RepoFixture } from '../../../test/fixtures.js';
import { NO_TERMINAL } from '../../../test/terminal.js';
import { listFiles } from '../web/list-files.js';
import { createNodeListen } from '../web/node-listen.js';
import { ui, type UiDeps } from './ui.js';

const TOKEN = 'fake-token-0123456789abcdef0123456789abcdef0123456789abcdef01234';
const FAKE_KEY = 'fake-openrouter-key-never-shown';
const URL_LINE = /→ (http:\/\/127\.0\.0\.1:\d+\/\?token=\S+)/;

type Started = { readonly exit: Promise<number>; readonly url: string; readonly stop: () => void };

describe('ui', () => {
  const cleanups: RepoFixture[] = [];
  let stderr: string[];

  afterEach(async () => {
    vi.unstubAllEnvs();
    await Promise.all(cleanups.splice(0).map((fixture) => fixture.cleanup()));
  });

  async function aServersFolder(): Promise<string> {
    const repo = await createRepoFixture({ mcp: 'healthy', config: 'healthy', api: 'v1' });
    cleanups.push(repo);
    const servers = await createServersFixture({ orders: 'orders', 'loose-schema': 'loose-schema' }, repo.path);
    cleanups.push(servers);
    return servers.path;
  }

  function deps(signals: EventEmitter, onLine: (line: string) => void = () => undefined): UiDeps {
    stderr = [];
    return {
      ...NO_TERMINAL,
      clock: () => new Date('2026-10-01T00:00:00.000Z'),
      readFile: (path) => readFile(path, 'utf8'),
      writeFile: async (path, text) => {
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, text, 'utf8');
      },
      stdout: () => undefined,
      stderr: (line) => {
        stderr.push(line);
        onLine(line);
      },
      listFiles,
      listen: createNodeListen(signals),
      token: TOKEN,
      newId: () => 'job-1',
      commands: {},
    };
  }

  async function start(args: readonly string[]): Promise<Started> {
    const signals = new EventEmitter();
    let printed: (url: string) => void = () => undefined;
    const url = new Promise<string>((resolve) => {
      printed = resolve;
    });
    const exit = ui(args, deps(signals, (line) => {
      const match = URL_LINE.exec(line);
      if (match?.[1] !== undefined) printed(match[1]);
    }));
    return { exit, url: await Promise.race([url, exit.then((code) => Promise.reject(new Error(`ui exited ${code}: ${stderr.join('\n')}`)))]), stop: () => signals.emit('SIGINT') };
  }

  it('ui_serversFolder_printsTheUrlServesTheListAndExits0OnCtrlC', async () => {
    const started = await start(['--servers', await aServersFolder(), '--port', '0']);

    const response = await fetch(started.url);
    started.stop();

    expect(response.status).toBe(200);
    expect(await response.text()).toContain('href="/servers/loose-schema"');
    expect(await started.exit).toBe(0);
    expect(stderr[0]).toBe('  web UI · 2 server folders');
  });

  it('ui_cookieFromTheFirstVisit_admitsLaterRequestsWithoutTheToken', async () => {
    const started = await start(['--servers', await aServersFolder(), '--port', '0']);
    const cookie = (await fetch(started.url)).headers.get('set-cookie')?.split(';')[0] ?? '';

    const response = await fetch(new URL('/static/app.css', started.url), { headers: { cookie } });
    started.stop();
    await started.exit;

    expect(response.status).toBe(200);
  });

  it('ui_fakeKeyInTheEnvironment_reachesNoPage', async () => {
    vi.stubEnv('OPENROUTER_API_KEY', FAKE_KEY);
    const started = await start(['--servers', await aServersFolder(), '--port', '0']);
    const base = new URL(started.url);

    const bodies = await Promise.all(['/', '/static/app.css', '/static/app.js', '/servers/orders'].map(async (path) => (await fetch(new URL(`${path}?token=${TOKEN}`, base))).text()));
    started.stop();
    await started.exit;

    expect(bodies.filter((body) => body.includes(FAKE_KEY))).toEqual([]);
  });

  it('ui_takenPort_exits1NamingThePort', async () => {
    const taken: Server = createServer();
    await new Promise<void>((resolve) => taken.listen(0, '127.0.0.1', resolve));
    const { port } = taken.address() as AddressInfo;
    try {
      const code = await ui(['--servers', await aServersFolder(), '--port', String(port)], deps(new EventEmitter()));

      expect(code).toBe(1);
      expect(stderr).toEqual([`port ${port} is taken: pass another with --port`]);
    } finally {
      taken.close();
    }
  });

  it('ui_noServerFolder_exits1', async () => {
    const empty = await mkdtemp(join(tmpdir(), 'servers-'));
    await mkdir(join(empty, 'not-a-server-folder'));
    try {
      const code = await ui(['--servers', empty, '--port', '0'], deps(new EventEmitter()));

      expect(code).toBe(1);
      expect(stderr).toEqual([`${empty} holds no server folder: each is a folder with a pipeline.yaml`]);
    } finally {
      await rm(empty, { recursive: true, force: true });
    }
  });

  it.each([[['--servers', 'x', '--port', 'abc']], [['--servers', 'x', '--port', '70000']], [['--port', '0']], [['--servers', 'x', '--host', '0.0.0.0']]])('ui_%j_exits2WithUsage', async (args) => {
    expect(await ui(args, deps(new EventEmitter()))).toBe(2);
    expect(stderr).toEqual(['Usage: self-maintaining-mcp ui --servers <dir> [--port <n>] [--settings <adapt.yaml>]']);
  });
});
