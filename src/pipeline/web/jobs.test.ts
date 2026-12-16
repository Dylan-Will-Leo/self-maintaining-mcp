import { execFile } from 'node:child_process';
import { cp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEmbeddings } from '../../../test/fake-embeddings.js';
import { createFakeModel } from '../../../test/fake-model.js';
import { createRepoFixture, createServersFixture, loadAgentLlmFixture, loadFactoryRunFixture, type RepoFixture, reportFixturePath } from '../../../test/fixtures.js';
import { parseTraceLog } from '../../code-factory/index.js';
import { applyTrace, type FactoryProgress, startFactoryProgress } from '../ui/factory-progress.js';
import { aRegistryDeps } from '../../../test/registry-deps.js';
import { DEFAULT_SETTINGS_PATH } from '../folder-files.js';
import { STATIC_DIR } from '../commands/ui.js';
import { createCommands, type Registry } from '../registry.js';
import { parseLine } from '../shell/parse-line.js';
import { BIN, commandLine } from './command-line.js';
import type { WebHandler, WebResponse } from './http.js';
import type { Job } from './jobs.js';
import { listFiles } from './list-files.js';
import { createWebServer } from './server.js';

const PORT = 4848;
const TOKEN = 'fake-token';
const HEADERS = { host: `127.0.0.1:${PORT}`, cookie: `smm-token-${PORT}=${TOKEN}`, origin: `http://127.0.0.1:${PORT}` };
const WINDOW = ['--since', '2026-09-01T00:00:00Z', '--until', '2026-09-30T23:59:59Z'];
const TIMEOUT_MS = 180_000;
const MODEL_ENV = {
  OPENROUTER_API_KEY: 'fake-openrouter-key',
  ADAPT_MODEL_ANALYSER: 'fake/analyser',
  ADAPT_MODEL_CODER: 'fake/coder',
  ADAPT_MODEL_TESTER: 'fake/tester',
  ADAPT_MODEL_REVIEWER: 'fake/reviewer',
  ADAPT_MODEL_PRICES: JSON.stringify({ 'fake/coder': { input: 1, output: 1 }, 'fake/tester': { input: 1, output: 1 }, 'fake/reviewer': { input: 1, output: 1 } }),
};

// One second later on each call, so no progress event is held back by the throttle.
const aTickingClock = (): (() => Date) => {
  let ms = Date.parse('2026-10-01T09:30:00.000Z');
  return () => new Date((ms += 1000));
};

type Sent = { readonly event: string; readonly data: unknown };

async function eventsOf(response: WebResponse): Promise<readonly Sent[]> {
  const sent: Sent[] = [];
  for await (const chunk of response.events ?? []) {
    const [event = '', data = ''] = chunk.trim().split('\n').map((line) => line.slice(line.indexOf(': ') + 2));
    sent.push({ event, data: JSON.parse(data) as unknown });
  }
  return sent;
}

describe('web UI jobs', () => {
  const cleanups: RepoFixture[] = [];
  let servers: string;
  let ids = 0;
  let uiStderr: string[];

  beforeAll(async () => {
    const [healthy, looseSchema] = await Promise.all([createRepoFixture({ mcp: 'healthy', config: 'healthy', api: 'v1' }), createRepoFixture({ mcp: 'loose-schema', config: 'healthy' })]);
    cleanups.push(healthy, looseSchema);
    const fixture = await createServersFixture({ orders: 'orders', second: 'orders' }, healthy.path);
    const factoryFolder = await createServersFixture({ 'loose-schema': 'loose-schema' }, looseSchema.path);
    cleanups.push(fixture, factoryFolder);
    servers = fixture.path;
    await cp(join(factoryFolder.path, 'loose-schema'), join(servers, 'loose-schema'), { recursive: true });
  }, TIMEOUT_MS);

  afterAll(async () => {
    await Promise.all(cleanups.map((fixture) => fixture.cleanup()));
  });

  async function aHandler(commands: Registry, clock: () => Date = () => new Date('2026-10-01T09:30:00.000Z')): Promise<WebHandler> {
    uiStderr = [];
    return createWebServer({
      servers,
      port: PORT,
      token: TOKEN,
      staticDir: STATIC_DIR,
      defaults: await readFile(DEFAULT_SETTINGS_PATH, 'utf8'),
      readFile: (path) => readFile(path, 'utf8'),
      listFiles,
      commands,
      clock,
      newId: () => `job-${(ids += 1)}`,
      stderr: (line) => uiStderr.push(line),
    });
  }

  const post = (handler: WebHandler, body: unknown, headers: Record<string, string> = {}): Promise<WebResponse> =>
    handler({ method: 'POST', url: '/api/jobs', headers: { ...HEADERS, ...headers }, body: JSON.stringify(body) });

  const get = (handler: WebHandler, url: string): Promise<WebResponse> => handler({ method: 'GET', url, headers: HEADERS, body: '' });

  async function finished(handler: WebHandler, started: WebResponse): Promise<Job> {
    const { id } = JSON.parse(started.body) as Job;
    const events = await eventsOf(await get(handler, `/api/jobs/${id}/events`));
    return events.at(-1)?.data as Job;
  }

  it('job_adaptRulesOnly_runsLikeTheCliAndItsReportAppearsOnTheFolderPage', async () => {
    const handler = await aHandler(createCommands(aRegistryDeps()));
    const argv = ['adapt', '--server', join(servers, 'orders'), ...WINDOW, '--rules-only'];

    const started = await post(handler, { argv });
    const job = await finished(handler, started);

    expect(started.status).toBe(201);
    expect(job).toMatchObject({ server: 'orders', argv, commandLine: commandLine(argv), status: 'done', exitCode: 0, stderr: [], endedAt: '2026-10-01T09:30:00.000Z' });
    expect(job.result).toMatchObject({ reports: { json: join(servers, 'orders', 'reports', '2026-09-30-adapt.json') }, findings: { critical: 0 } });
    expect((await get(handler, '/servers/orders')).body).toContain('href="/servers/orders/reports/2026-09-30-adapt.json"');
    expect(JSON.parse((await get(handler, `/api/jobs/${job.id}`)).body)).toEqual(job);
  });

  it('job_secondOnTheSameFolder_is409AndOneOnAnotherFolderRuns', async () => {
    const handler = await aHandler(createCommands(aRegistryDeps()));
    const adaptOn = (folder: string) => ({ argv: ['adapt', '--server', join(servers, folder), ...WINDOW, '--rules-only'] });

    const first = await post(handler, adaptOn('orders'));
    const second = await post(handler, adaptOn('orders'));
    const other = await post(handler, adaptOn('second'));

    expect([first.status, second.status, other.status]).toEqual([201, 409, 201]);
    expect(second.body).toBe('orders already has a running job');
    await Promise.all([finished(handler, first), finished(handler, other)]);
    expect((await post(handler, adaptOn('orders'))).status).toBe(201);
  });

  it.each([
    ['a bad flag', ['adapt', '--server', 'x', '--bogus'], 400, 'Usage: self-maintaining-mcp adapt --server <dir>'],
    ['collect-spec', ['collect-spec', '--spec', 'a', '--ref', 'b', '--out', 'c'], 403, 'collect-spec runs only from the CLI'],
    ['ui', ['ui', '--servers', '.'], 403, 'ui runs only from the CLI'],
    ['an unknown command', ['rm', '-rf'], 404, 'Unknown command: rm'],
    ['a folder outside --servers', ['adapt', '--server', '/etc'], 403, '--server must be a server folder under --servers'],
  ])('job_%s_isRefused', async (_, argv, status, message) => {
    const response = await post(await aHandler(createCommands(aRegistryDeps())), { argv });

    expect(response.status).toBe(status);
    expect(response.body.startsWith(message)).toBe(true);
  });

  it.each([{}, { argv: [] }, { argv: 'adapt' }, { argv: ['adapt'], extra: 1 }])('job_body%j_is400', async (body) => {
    expect((await post(await aHandler(createCommands(aRegistryDeps())), body)).status).toBe(400);
  });

  it('job_factoryWithoutDryRun_needsTheFolderNameTyped', async () => {
    const handler = await aHandler(createCommands(aRegistryDeps()));
    const argv = ['factory', '--server', join(servers, 'loose-schema'), '--report', reportFixturePath('loose-schema')];

    const [none, wrong] = await Promise.all([post(handler, { argv }), post(handler, { argv, confirm: 'orders' })]);

    expect([none.status, wrong.status]).toEqual([403, 403]);
    expect(none.body).toBe('factory leaves this machine: confirm by typing "loose-schema"');
  });

  it(
    'job_factoryDryRun_runsWithNoConfirmationAndSendsTheProgressStatesTheTerminalDraws',
    async () => {
      const model = createFakeModel({
        'tester-write': await loadAgentLlmFixture('tester-write'),
        'tool-design-change': await loadAgentLlmFixture('tool-design-change'),
        'reviewer-review': await loadAgentLlmFixture('reviewer-review'),
      });
      const commands = createCommands(
        aRegistryDeps({ env: MODEL_ENV, run: promisify(execFile), createModel: (_config, role) => (role === 'analyser' ? createFakeModel() : model), createEmbeddings: () => createFakeEmbeddings() }),
      );
      const handler = await aHandler(commands, aTickingClock());
      const folder = join(servers, 'loose-schema');
      const started = await post(handler, { argv: ['factory', '--server', folder, '--report', reportFixturePath('loose-schema'), '--dry-run'] });

      const events = await eventsOf(await get(handler, `/api/jobs/${(JSON.parse(started.body) as Job).id}/events`));

      const job = events.at(-1)?.data as Job;
      expect(job).toMatchObject({ status: 'done', exitCode: 0, result: { branch: 'code-factory/orders-2026-10-01', outcomes: [{ status: 'committed' }] } });
      const states = events.filter(({ event }) => event === 'progress').map(({ data }) => (data as { readonly state: FactoryProgress }).state);
      const [first] = states;
      if (first === undefined) throw new Error('no progress event');
      const traces = parseTraceLog(await readFile(join(folder, 'traces.jsonl'), 'utf8'));
      const expected = traces.reduce<FactoryProgress[]>((all, trace) => [...all, applyTrace(all.at(-1) ?? first, trace)], [first]);
      expect(states.slice(0, -1)).toEqual(expected);
      expect(states.at(-1)?.end).toMatchObject({ branch: 'code-factory/orders-2026-10-01' });
      expect(events.find(({ event }) => event === 'progress')?.data).toMatchObject({ html: expect.stringContaining('<h3>factory · orders · 1 work item · dry run</h3>') as unknown });
    },
    TIMEOUT_MS,
  );

  it('events_pageOpenedPartway_getsTheLatestProgressFirstThenLiveEvents', async () => {
    const adapt = createCommands(aRegistryDeps()).adapt;
    if (adapt === undefined) throw new Error('no adapt command');
    const { run } = await loadFactoryRunFixture('loose-schema');
    const start = startFactoryProgress({ server: 'orders', workItems: run.workItems, dryRun: true });
    const later = { ...start, dryRun: false };
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const handler = await aHandler({
      adapt: {
        ...adapt,
        run: async (_argv, io) => {
          io.progress?.(start);
          io.progress?.(later);
          await gate;
          io.stderr('finished');
          return 0;
        },
      },
    });
    const started = await post(handler, { argv: ['adapt', '--server', join(servers, 'orders')] });

    const response = await get(handler, `/api/jobs/${(JSON.parse(started.body) as Job).id}/events`);
    release();
    const events = await eventsOf(response);

    expect(events.map(({ event }) => event)).toEqual(['progress', 'stderr', 'done']);
    expect(events[0]?.data).toMatchObject({ state: later });
  });

  it('job_commandThatThrows_endsWithItsMessageAndKeepsTheStackOffThePage', async () => {
    const adapt = createCommands(aRegistryDeps()).adapt;
    if (adapt === undefined) throw new Error('no adapt command');
    const handler = await aHandler({ adapt: { ...adapt, run: () => Promise.reject(new Error('disk on fire')) } });

    const job = await finished(handler, await post(handler, { argv: ['adapt', '--server', join(servers, 'orders')] }));

    expect(job).toMatchObject({ status: 'done', exitCode: 1, stderr: ['disk on fire'] });
    expect(uiStderr.join('\n')).toContain('Error: disk on fire\n    at ');
  });

  it('events_pageOpenedAfterTheJobEnded_getsItsLinesThenDone', async () => {
    const handler = await aHandler(createCommands(aRegistryDeps()));
    const started = await post(handler, { argv: ['adapt', '--server', join(servers, 'orders'), '--until', 'not-a-time'] });
    await finished(handler, started);

    const events = await eventsOf(await get(handler, `/api/jobs/${(JSON.parse(started.body) as Job).id}/events`));

    expect(events.map(({ event }) => event)).toEqual(['stderr', 'done']);
    expect(events[0]?.data).toMatch(/^Usage: self-maintaining-mcp adapt/);
    expect(events[1]?.data).toMatchObject({ exitCode: 2 });
  });

  it('get_commands_listsEveryCommandsInfo', async () => {
    const commands = createCommands(aRegistryDeps());
    const { status, body } = await get(await aHandler(commands), '/api/commands');

    expect(status).toBe(200);
    expect(JSON.parse(body)).toEqual(JSON.parse(JSON.stringify(Object.values(commands).map(({ info }) => info))));
  });

  it.each(['/api/jobs/nope', '/api/jobs/nope/events', '/api/jobs/nope/other/x'])('get_%s_is404', async (url) => {
    expect((await get(await aHandler({}), url)).status).toBe(404);
  });
});

describe('commandLine', () => {
  it.each([
    [['adapt', '--server', '/servers/orders', '--rules-only']],
    [['adapt', '--server', '/my servers/orders']],
    [['factory', '--report', "it's here.json", '--report', 'a "quoted" name']],
    [['spec', '--changelog', 'back\\slash and $HOME `x`']],
    [['adapt', '--server', '']],
  ])('commandLine_%j_parsesBackToTheSameArgv', (argv) => {
    expect(parseLine(commandLine(argv))).toEqual({ kind: 'command', argv: [BIN, ...argv] });
  });
});
