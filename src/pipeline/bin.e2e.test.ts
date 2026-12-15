import { execFile } from 'node:child_process';
import { access, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { parseDocument } from 'yaml';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRepoFixture, createServerFolderFixture, fixtureServerCommand, loadApiFixture, type RepoFixture } from '../../test/fixtures.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const BIN = join(ROOT, 'dist', 'bin.js');
const LOOSE_SCHEMA_REPORT = join(ROOT, 'fixtures', 'reports', 'loose-schema.json');
const WINDOW = ['--since', '2026-09-01T00:00:00Z', '--until', '2026-09-30T23:59:59Z'];
const COMMANDS = ['collect-spec', 'collect', 'adapt', 'replay', 'spec', 'factory', 'revise', 'scorecard', 'pr-outcome', 'learn'];
const TIMEOUT_MS = 60_000;

// Only PATH, plus SystemRoot on Windows, which Node child processes need to start.
const ENV = { PATH: process.env['PATH'] ?? '', ...(process.platform === 'win32' ? { SystemRoot: process.env['SystemRoot'] ?? '' } : {}) };

type Result = { readonly code: number; readonly stdout: string; readonly stderr: string };

async function bin(...args: readonly string[]): Promise<Result> {
  try {
    const { stdout, stderr } = await promisify(execFile)(process.execPath, [BIN, ...args], { cwd: ROOT, env: ENV, timeout: TIMEOUT_MS });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const { code, stdout, stderr } = error as { code?: unknown; stdout?: string; stderr?: string };
    if (typeof code !== 'number') throw error;
    return { code, stdout: stdout ?? '', stderr: stderr ?? '' };
  }
}

const git = async (cwd: string, ...args: readonly string[]) => (await promisify(execFile)('git', args, { cwd })).stdout.trim();

describe('the built binary', () => {
  const cleanups: RepoFixture[] = [];
  let repo: string;
  let server: string;

  beforeAll(async () => {
    await access(BIN).catch((error: unknown) => {
      throw new Error(`${BIN} is missing: run npm run build first`, { cause: error });
    });
    const repoFixture = await createRepoFixture({ mcp: 'healthy', config: 'healthy', api: 'v1' });
    cleanups.push(repoFixture);
    const serverFixture = await createServerFolderFixture('orders', repoFixture.path);
    cleanups.push(serverFixture);
    repo = repoFixture.path;
    server = serverFixture.path;
    const pipelinePath = join(server, 'pipeline.yaml');
    const pipeline = parseDocument(await readFile(pipelinePath, 'utf8'));
    pipeline.setIn(['tools', 'command'], fixtureServerCommand('healthy'));
    await writeFile(pipelinePath, pipeline.toString());
    const observation = { kind: 'spec', collector: 'spec-source', collectedAt: '2026-09-30T00:00:00.000Z', origin: 'ci', ref: 'ref-v1', spec: await loadApiFixture('v1') };
    await writeFile(join(server, 'observations.jsonl'), `${JSON.stringify(observation)}\n`);
  }, TIMEOUT_MS);

  afterAll(async () => {
    await Promise.all(cleanups.map((fixture) => fixture.cleanup()));
  });

  it.each([
    ['no command', []],
    ['an unknown command', ['deploy']],
  ])('bin_%s_exits2WithUsageListingEveryCommand', async (_name, args) => {
    const { code, stdout, stderr } = await bin(...args);

    expect(code).toBe(2);
    expect(stdout).toBe('');
    expect(stderr).toContain(`Commands: ${COMMANDS.join(', ')}`);
  });

  it('bin_adaptRulesOnly_writesBothReportsAndPrintsOneJsonLine', async () => {
    const { code, stdout, stderr } = await bin('adapt', '--server', server, '--rules-only', ...WINDOW);

    expect(stderr).toBe('');
    expect(code).toBe(0);
    const lines = stdout.trimEnd().split('\n');
    expect(lines).toHaveLength(1);
    const { reports } = JSON.parse(lines[0] ?? '') as { reports: { json: string; markdown: string } };
    await expect(access(reports.json)).resolves.toBeUndefined();
    await expect(access(reports.markdown)).resolves.toBeUndefined();
  }, TIMEOUT_MS);

  it('bin_specOnV1Observation_exits0WithZeroFindings', async () => {
    const { code, stdout, stderr } = await bin('spec', '--server', server, '--rules-only');

    expect(stderr).toBe('');
    expect(code).toBe(0);
    expect(stdout.trimEnd().split('\n')).toHaveLength(1);
    expect(JSON.parse(stdout)).toMatchObject({ findings: { critical: 0, high: 0, medium: 0, low: 0 } });
  }, TIMEOUT_MS);

  it('bin_factoryDryRunWithoutModelConfig_exits1NamingTheVariableAndLeavesTheRepo', async () => {
    const head = await git(repo, 'rev-parse', 'HEAD');
    const branch = await git(repo, 'branch', '--show-current');

    const { code, stdout, stderr } = await bin('factory', '--server', server, '--report', LOOSE_SCHEMA_REPORT, '--dry-run');

    expect(code).toBe(1);
    expect(stdout).toBe('');
    expect(stderr.trim()).toBe('OPENROUTER_API_KEY is not set');
    expect(await git(repo, 'rev-parse', 'HEAD')).toBe(head);
    expect(await git(repo, 'branch', '--show-current')).toBe(branch);
    expect(await git(repo, 'status', '--porcelain')).toBe('');
  }, TIMEOUT_MS);
});
