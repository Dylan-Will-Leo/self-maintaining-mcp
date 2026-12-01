import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeApi, FAKE_PROBE_KEY } from '../../../test/fake-api.js';
import { createServerFolderFixture } from '../../../test/fixtures.js';
import { createJsonlObservationSink, parseObservationLog, type RunCollectorsSummary } from '../../api/index.js';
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

  describe('--server', () => {
    let server: Awaited<ReturnType<typeof createServerFolderFixture>>;

    beforeEach(async () => {
      server = await createServerFolderFixture('orders', dir);
    });

    afterEach(async () => {
      await server.cleanup();
    });

    const folderLog = async () => parseObservationLog(await readFile(join(server.path, 'observations.jsonl'), 'utf8'));

    it('collect_server_appendsObservationsToTheFolderLog', async () => {
      const exitCode = await collect(['--server', server.path, '--gateway-log', GATEWAY_LOG], await deps());

      expect(exitCode).toBe(0);
      expect(new Set((await folderLog()).map((o) => o.collector))).toEqual(new Set(['spec-source', 'sandbox-probe', 'production-probe', 'gateway-logs']));
      expect(stderr).toEqual([]);
    });

    it('collect_serverRunTwice_appendsToTheSameLog', async () => {
      await collect(['--server', server.path, '--gateway-log', GATEWAY_LOG], await deps());
      const first = (await folderLog()).length;

      await collect(['--server', server.path, '--gateway-log', GATEWAY_LOG], await deps());

      expect((await folderLog()).length).toBeGreaterThan(first);
    });

    it('collect_serverWithoutApiYaml_exits1NamingIt', async () => {
      await rm(join(server.path, 'api.yaml'));

      expect(await collect(['--server', server.path], await deps())).toBe(1);
      expect(stderr.join('\n')).toContain(join(server.path, 'api.yaml'));
    });

    it('collect_serverWithConfigOrLog_exits2WithUsage', async () => {
      expect(await collect(['--server', server.path, '--log', log], await deps())).toBe(2);
      expect(stderr.join('\n')).toContain('Usage: self-maintaining-mcp collect --server <dir>');
    });
  });

  it('collect_configAndLog_printsDeprecationToStderr', async () => {
    await collect(['--config', CONFIG, '--log', log, '--gateway-log', GATEWAY_LOG], await deps());

    expect(stderr).toEqual([expect.stringMatching(/--config and --log are deprecated: use --server <dir>/)]);
  });
});
