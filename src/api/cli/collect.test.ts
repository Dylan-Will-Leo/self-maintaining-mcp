import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeApi, FAKE_PROBE_KEY } from '../../../test/fake-api.js';
import { createJsonlObservationSink, type RunCollectorsSummary } from '../index.js';
import { collect, type CollectDeps } from './collect.js';

const FIXTURES_DIR = fileURLToPath(new URL('../../../fixtures/', import.meta.url));
const CONFIG = `${FIXTURES_DIR}api/v1/api.yaml`;
const GATEWAY_LOG = `${FIXTURES_DIR}gateway/healthy.jsonl`;
const ENV = { ORDERS_SANDBOX_PROBE_KEY: FAKE_PROBE_KEY, ORDERS_PROBE_KEY: FAKE_PROBE_KEY };

describe('collect', () => {
  let dir: string;
  let log: string;
  let stdout: string[];
  let stderr: string[];

  const deps = async (env: Readonly<Record<string, string | undefined>> = ENV): Promise<CollectDeps> => ({
    clock: () => new Date('2026-10-26T00:00:00.000Z'),
    fetch: (await createFakeApi('v1')).fetch,
    env,
    readFile: (path) => readFile(path, 'utf8'),
    createSink: createJsonlObservationSink,
    stdout: (line) => stdout.push(line),
    stderr: (line) => stderr.push(line),
  });

  const summary = () => JSON.parse(stdout.join('\n')) as RunCollectorsSummary;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'collect-'));
    log = join(dir, 'observations.jsonl');
    stdout = [];
    stderr = [];
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('collect_noLogYet_startsOneAndPrintsSummary', async () => {
    const exitCode = await collect(['--config', CONFIG, '--log', log, '--gateway-log', GATEWAY_LOG], await deps());

    expect(exitCode).toBe(0);
    expect(summary()).toMatchObject({ failed: [], collected: { 'spec-source': 1, 'sandbox-probe': 4, 'production-probe': 2 } });
  });

  it('collect_gatewayConfiguredButNoGatewayLog_reportsGatewayLogsFailedAndExits1', async () => {
    const exitCode = await collect(['--config', CONFIG, '--log', log], await deps());

    expect(exitCode).toBe(1);
    expect(summary().failed).toEqual([{ collector: 'gateway-logs', reason: expect.stringMatching(/--gateway-log/) }]);
  });

  it('collect_emptyEnvValue_isTreatedAsMissingKey', async () => {
    await collect(['--config', CONFIG, '--log', log, '--gateway-log', GATEWAY_LOG], await deps({ ...ENV, ORDERS_PROBE_KEY: '' }));

    expect(summary().failed).toEqual([{ collector: 'production-probe', reason: 'probe key ORDERS_PROBE_KEY is not set' }]);
  });

  it('collect_invalidConfig_exits1NamingTheFile', async () => {
    const config = join(dir, 'api.yaml');
    await writeFile(config, 'probeTag: has spaces\n');

    expect(await collect(['--config', config, '--log', log], await deps())).toBe(1);
    expect(stderr.join('\n')).toContain(config);
  });

  it('collect_corruptLog_exits1NamingTheLine', async () => {
    await writeFile(log, '{"kind":\n');

    expect(await collect(['--config', CONFIG, '--log', log], await deps())).toBe(1);
    expect(stderr.join('\n')).toMatch(/observation log line 1/);
  });

  it('collect_missingConfig_exits1NamingThePath', async () => {
    const missing = join(dir, 'missing.yaml');

    expect(await collect(['--config', missing, '--log', log], await deps())).toBe(1);
    expect(stderr.join('\n')).toContain(missing);
  });

  it.each([
    ['no arguments', []],
    ['a missing --log', ['--config', 'api.yaml']],
    ['an unknown flag', ['--config', 'api.yaml', '--log', 'o.jsonl', '--probe-key', 'fake']],
  ])('collect_%s_exits2WithUsage', async (_, args) => {
    expect(await collect(args, await deps())).toBe(2);
    expect(stderr.join('\n')).toMatch(/Usage: self-maintaining-mcp collect --config <api\.yaml> --log <observations\.jsonl> \[--gateway-log <access\.jsonl>\]/);
  });
});
