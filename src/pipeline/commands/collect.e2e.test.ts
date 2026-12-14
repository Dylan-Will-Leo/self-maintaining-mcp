import { copyFile, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeApi, FAKE_PROBE_KEY, type FakeApi } from '../../../test/fake-api.js';
import { loadGatewayLogFixture, loadSourceConfigFixture } from '../../../test/fixtures.js';
import { createJsonlObservationSink, parseObservationLog, type RunCollectorsSummary } from '../../api/index.js';
import { collect } from './collect.js';
import { NO_TERMINAL } from '../../../test/terminal.js';

const FIXTURES_DIR = fileURLToPath(new URL('../../../fixtures/', import.meta.url));
const CONFIG = `${FIXTURES_DIR}api/v1/api.yaml`;
const GATEWAY_LOG = `${FIXTURES_DIR}gateway/healthy.jsonl`;
const RESPONSES_DIR = `${FIXTURES_DIR}api/v1/responses/`;
const ENV = { ORDERS_SANDBOX_PROBE_KEY: FAKE_PROBE_KEY, ORDERS_PROBE_KEY: FAKE_PROBE_KEY };
const PRODUCTION_HOST = 'api.orders.example.test';
const MIN_LENGTH = 4;

function stringsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringsOf);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(stringsOf);
  return [];
}

async function sourceStrings(): Promise<string[]> {
  const files = await readdir(RESPONSES_DIR);
  const bodies = await Promise.all(files.map(async (file) => JSON.parse(await readFile(`${RESPONSES_DIR}${file}`, 'utf8')) as { body: unknown }));
  const gatewayLines = (await loadGatewayLogFixture('healthy')).trim().split('\n').map((line) => JSON.parse(line) as unknown);
  return [...new Set([...bodies.flatMap(({ body }) => stringsOf(body)), ...gatewayLines.flatMap(stringsOf)])].filter(
    (value) => value.length >= MIN_LENGTH && Number.isNaN(Date.parse(value)),
  );
}

describe('collect end to end', () => {
  let dir: string;
  let log: string;
  let api: FakeApi;
  let stdout: string[];

  const run = (env: Readonly<Record<string, string | undefined>> = ENV) =>
    collect(['--server', dir, '--gateway-log', GATEWAY_LOG], {
      ...NO_TERMINAL,
      clock: () => new Date('2026-10-26T00:00:00.000Z'),
      fetch: api.fetch,
      env,
      readFile: (path) => readFile(path, 'utf8'),
      createSink: createJsonlObservationSink,
      stdout: (line) => stdout.push(line),
      stderr: () => undefined,
    });

  const readLog = async () => parseObservationLog(await readFile(log, 'utf8'));

  const summary = () => JSON.parse(stdout.join('\n')) as RunCollectorsSummary;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'collect-e2e-'));
    log = join(dir, 'observations.jsonl');
    await copyFile(CONFIG, join(dir, 'api.yaml'));
    api = await createFakeApi('v1');
    stdout = [];
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('collect_v1_everyCollectorWritesObservationsToAParseableLog', async () => {
    expect(await run()).toBe(0);

    const observations = await readLog();
    expect(new Set(observations.map((o) => o.collector))).toEqual(new Set(['spec-source', 'sandbox-probe', 'production-probe', 'gateway-logs']));
    expect(summary().failed).toEqual([]);
  });

  it('collect_v1_tagsEveryRequestAndKeepsProductionSafeAndWithinBudget', async () => {
    const config = await loadSourceConfigFixture('v1');

    await run();

    const toProduction = api.requests.filter((r) => new URL(r.url).host === PRODUCTION_HOST && !r.url.endsWith('/openapi.yaml'));
    const toSandbox = api.requests.filter((r) => new URL(r.url).host !== PRODUCTION_HOST);
    expect(api.requests.filter((r) => r.headers.get('x-probe') !== 'self-maintaining-mcp')).toEqual([]);
    expect(toProduction.filter((r) => !['GET', 'HEAD'].includes(r.method))).toEqual([]);
    expect(toProduction.length).toBeLessThanOrEqual(config.production?.dailyBudget ?? 0);
    expect(toSandbox.length).toBeLessThanOrEqual(config.sandbox?.maxCallsPerRun ?? 0);
  });

  it('collect_v1_logHoldsNoResponseOrGatewayValueOutsideTheSpecText', async () => {
    await run();

    const withoutSpec = JSON.stringify((await readLog()).filter((o) => o.kind !== 'spec'));
    const values = await sourceStrings();

    expect(values).toEqual(expect.arrayContaining(['Fake Customer A', 'ord_1001', '203.0.113.10', 'alice', '/v1/orders?status=open&limit=2']));
    expect(values.filter((value) => withoutSpec.includes(value))).toEqual([]);
  });

  it('collect_failingSandbox_keepsTheOtherObservationsAndReportsSandboxFailed', async () => {
    expect(await run({ ORDERS_PROBE_KEY: FAKE_PROBE_KEY })).toBe(1);

    expect(summary().failed).toEqual([{ collector: 'sandbox-probe', reason: 'probe key ORDERS_SANDBOX_PROBE_KEY is not set' }]);
    expect(new Set((await readLog()).map((o) => o.collector))).toEqual(new Set(['spec-source', 'production-probe', 'gateway-logs']));
  });

  it('collect_secondRun_spendsConditionalRequestsAndRecordsNoTrafficTwice', async () => {
    await run();
    stdout = [];

    await run();

    expect(summary().collected).toEqual({ 'spec-source': 0, 'sandbox-probe': 4, 'production-probe': 2, 'gateway-logs': 0 });
    expect((await readLog()).filter((o) => o.collector === 'production-probe').map((o) => (o.kind === 'probe' ? o.status : 0))).toEqual([200, 200, 304, 304]);
  });
});
