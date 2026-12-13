import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeApi, FAKE_PROBE_KEY } from '../../../test/fake-api.js';
import { createJsonlObservationSink, parseObservationLog, type RunCollectorsSummary } from '../../api/index.js';
import { collect, type CollectDeps } from './collect.js';
import { A_TERMINAL, INTERACTIVE, NO_TERMINAL } from '../../../test/terminal.js';

const FIXTURES_DIR = fileURLToPath(new URL('../../../fixtures/', import.meta.url));
const CONFIG = `${FIXTURES_DIR}api/v1/api.yaml`;
const GATEWAY_LOG = `${FIXTURES_DIR}gateway/healthy.jsonl`;
const ENV = { ORDERS_SANDBOX_PROBE_KEY: FAKE_PROBE_KEY, ORDERS_PROBE_KEY: FAKE_PROBE_KEY };

describe('collect', () => {
  let dir: string;
  let config: string;
  let log: string;
  let stdout: string[];
  let stderr: string[];

  const deps = async (env: Readonly<Record<string, string | undefined>> = ENV, terminal = NO_TERMINAL): Promise<CollectDeps> => ({
    ...terminal,
    clock: () => new Date('2026-10-26T00:00:00.000Z'),
    fetch: (await createFakeApi('v1')).fetch,
    env,
    readFile: (path) => readFile(path, 'utf8'),
    createSink: createJsonlObservationSink,
    stdout: (line) => stdout.push(line),
    stderr: (line) => stderr.push(line),
  });

  const summary = () => JSON.parse(stdout.join('\n')) as RunCollectorsSummary;
  const readLog = async () => parseObservationLog(await readFile(log, 'utf8'));

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'collect-'));
    config = join(dir, 'api.yaml');
    log = join(dir, 'observations.jsonl');
    await copyFile(CONFIG, config);
    stdout = [];
    stderr = [];
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('collect_noLogYet_startsOneAndPrintsSummary', async () => {
    const exitCode = await collect(['--server', dir, '--gateway-log', GATEWAY_LOG], await deps());

    expect(exitCode).toBe(0);
    expect(stderr).toEqual([]);
    expect(summary()).toMatchObject({ failed: [], collected: { 'spec-source': 1, 'sandbox-probe': 4, 'production-probe': 2 } });
    expect(new Set((await readLog()).map((o) => o.collector))).toEqual(new Set(['spec-source', 'sandbox-probe', 'production-probe', 'gateway-logs']));
  });

  it('collect_stdoutATerminal_printsTheSummaryToStdoutInsteadOfTheJson', async () => {
    const exitCode = await collect(['--server', dir, '--gateway-log', GATEWAY_LOG], await deps(ENV, INTERACTIVE));

    expect(exitCode).toBe(0);
    expect(stderr).toEqual([]);
    expect(stdout).toHaveLength(1);
    expect(stdout[0]).toMatch(/^collect · collect-\w+\n\n {2}✓ spec-source /);
  });

  it('collect_stdoutATerminalWithJsonFlag_printsTheSameJsonAsWithoutATerminal', async () => {
    await collect(['--server', dir, '--gateway-log', GATEWAY_LOG], await deps());
    const plainStdout = stdout;
    stdout = [];

    await collect(['--server', dir, '--gateway-log', GATEWAY_LOG, '--json'], await deps(ENV, INTERACTIVE));

    expect(stderr).toEqual([]);
    expect(stdout.map((text) => Object.keys(JSON.parse(text) as object))).toEqual(plainStdout.map((text) => Object.keys(JSON.parse(text) as object)));
    expect(stdout[0]).toMatch(/^\{\n {2}"/);
  });

  it('collect_stdoutAPipeStderrATerminal_printsTheSummaryToStderrAndTheSameJsonToStdout', async () => {
    await collect(['--server', dir, '--gateway-log', GATEWAY_LOG], await deps(ENV, A_TERMINAL));

    expect(summary()).toMatchObject({ failed: [], collected: { 'spec-source': 1, 'sandbox-probe': 4, 'production-probe': 2 } });
    expect(stderr).toHaveLength(1);
    expect(stderr[0]).toMatch(/^collect · collect-\w+\n\n {2}✓ spec-source /);
  });

  it('collect_runTwice_appendsToTheSameLog', async () => {
    await collect(['--server', dir, '--gateway-log', GATEWAY_LOG], await deps());
    const first = (await readLog()).length;

    await collect(['--server', dir, '--gateway-log', GATEWAY_LOG], await deps());

    expect((await readLog()).length).toBeGreaterThan(first);
  });

  it('collect_gatewayConfiguredButNoGatewayLog_reportsGatewayLogsFailedAndExits1', async () => {
    const exitCode = await collect(['--server', dir], await deps());

    expect(exitCode).toBe(1);
    expect(summary().failed).toEqual([{ collector: 'gateway-logs', reason: expect.stringMatching(/--gateway-log/) }]);
  });

  it('collect_emptyEnvValue_isTreatedAsMissingKey', async () => {
    await collect(['--server', dir, '--gateway-log', GATEWAY_LOG], await deps({ ...ENV, ORDERS_PROBE_KEY: '' }));

    expect(summary().failed).toEqual([{ collector: 'production-probe', reason: 'probe key ORDERS_PROBE_KEY is not set' }]);
  });

  it('collect_invalidConfig_exits1NamingTheFile', async () => {
    await writeFile(config, 'probeTag: has spaces\n');

    expect(await collect(['--server', dir], await deps())).toBe(1);
    expect(stderr.join('\n')).toContain(config);
  });

  it('collect_corruptLog_exits1NamingTheLine', async () => {
    await writeFile(log, '{"kind":\n');

    expect(await collect(['--server', dir], await deps())).toBe(1);
    expect(stderr.join('\n')).toMatch(/observation log line 1/);
  });

  it('collect_noApiYaml_exits1NamingIt', async () => {
    await rm(config);

    expect(await collect(['--server', dir], await deps())).toBe(1);
    expect(stderr.join('\n')).toContain(config);
  });

  it.each([
    ['no arguments', []],
    ['the removed --config and --log', ['--config', 'api.yaml', '--log', 'o.jsonl']],
    ['an unknown flag', ['--server', 'dir', '--probe-key', 'fake']],
  ])('collect_%s_exits2WithUsage', async (_, args) => {
    expect(await collect(args, await deps())).toBe(2);
    expect(stderr.join('\n')).toBe('Usage: self-maintaining-mcp collect --server <dir> [--gateway-log <access.jsonl>]');
  });
});
