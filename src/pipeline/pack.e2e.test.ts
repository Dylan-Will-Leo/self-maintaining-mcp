import { execFile } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { parseDocument } from 'yaml';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createRepoFixture, createServerFolderFixture, fixtureServerCommand, type RepoFixture } from '../../test/fixtures.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PACKAGE = 'self-maintaining-mcp';
const WINDOW = ['--since', '2026-09-01T00:00:00Z', '--until', '2026-09-30T23:59:59Z'];
const SETUP_TIMEOUT_MS = 300_000;
const RUN_TIMEOUT_MS = 60_000;

const PackResultSchema = z.array(z.object({ filename: z.string(), files: z.array(z.object({ path: z.string() })) })).length(1);

type Result = { readonly code: number; readonly stdout: string; readonly stderr: string };

// npm install --offline needs registry metadata that npm ci never caches, so the package's production dependencies are
// linked from this repo's node_modules instead. Dev dependencies stay out, so the binary fails if it needs one.
async function linkProductionDependencies(nodeModules: string): Promise<void> {
  const { stdout } = await npm(['ls', '--omit=dev', '--all', '--parseable'], ROOT);
  const topLevel = new Set(
    stdout
      .trim()
      .split(/\r?\n/)
      .map((path) => relative(join(ROOT, 'node_modules'), path).split(sep))
      .filter((parts) => parts[0] !== '' && parts[0] !== '..' && !parts.includes('node_modules'))
      .map((parts) => (parts[0]?.startsWith('@') === true ? parts.slice(0, 2) : parts.slice(0, 1)).join(sep)),
  );
  for (const name of topLevel) {
    await mkdir(dirname(join(nodeModules, name)), { recursive: true });
    await symlink(join(ROOT, 'node_modules', name), join(nodeModules, name), 'junction');
  }
}

const npm = (args: readonly string[], cwd: string) => promisify(execFile)('npm', args, { cwd, timeout: SETUP_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, shell: process.platform === 'win32' });

describe('the packed package', () => {
  const cleanups: RepoFixture[] = [];
  let packDir: string;
  let installDir: string;
  let bin: string;
  let packedFiles: readonly string[];

  const run = async (...args: readonly string[]): Promise<Result> => {
    try {
      const { stdout, stderr } = await promisify(execFile)(process.execPath, [bin, ...args], { cwd: installDir, timeout: RUN_TIMEOUT_MS });
      return { code: 0, stdout, stderr };
    } catch (error) {
      const { code, stdout, stderr } = error as { code?: unknown; stdout?: string; stderr?: string };
      if (typeof code !== 'number') throw error;
      return { code, stdout: stdout ?? '', stderr: stderr ?? '' };
    }
  };

  beforeAll(async () => {
    await access(join(ROOT, 'dist', 'bin.js')).catch((error: unknown) => {
      throw new Error('dist/bin.js is missing: run npm run build first', { cause: error });
    });
    packDir = await mkdtemp(join(tmpdir(), 'pack-'));
    const [pack] = PackResultSchema.parse(JSON.parse((await npm(['pack', '--json', '--pack-destination', packDir], ROOT)).stdout));
    packedFiles = pack?.files.map((file) => file.path) ?? [];
    installDir = join(packDir, 'install');
    const installed = join(installDir, 'node_modules', PACKAGE);
    await mkdir(installed, { recursive: true });
    // Relative paths: Git for Windows' GNU tar reads C:\... as a remote host.
    await promisify(execFile)('tar', ['-xzf', pack?.filename ?? '', '-C', relative(packDir, installed), '--strip-components=1'], { cwd: packDir });
    await linkProductionDependencies(join(installDir, 'node_modules'));
    const { bin: binField } = z.object({ bin: z.record(z.string(), z.string()) }).parse(JSON.parse(await readFile(join(installed, 'package.json'), 'utf8')));
    bin = join(installed, binField[PACKAGE] ?? '');
  }, SETUP_TIMEOUT_MS);

  afterAll(async () => {
    await Promise.all(cleanups.map((fixture) => fixture.cleanup()));
    await rm(packDir, { recursive: true, force: true });
  });

  it('pack_files_holdTheRuntimeFilesAndNoSourceTestsOrFixtures', () => {
    expect(packedFiles.filter((path) => /^(src|test|fixtures|scripts|plans|tickets)\//.test(path))).toEqual([]);
    expect(packedFiles).toEqual(expect.arrayContaining(['dist/bin.js', 'config/adapt.yaml', 'memory/agents/tester/SKILL.md', 'README.md', 'package.json']));
  });

  it('installedBin_noCommand_exits2WithUsage', async () => {
    const { code, stdout, stderr } = await run();

    expect({ code, stdout }).toEqual({ code: 2, stdout: '' });
    expect(stderr).toContain('Commands: ');
  });

  it('installedBin_adaptRulesOnlyFromOutsideTheRepo_writesBothReports', { timeout: RUN_TIMEOUT_MS }, async () => {
    const repo = await createRepoFixture({ mcp: 'healthy', config: 'healthy', api: 'v1' });
    cleanups.push(repo);
    const server = await createServerFolderFixture('orders', repo.path);
    cleanups.push(server);
    const pipelinePath = join(server.path, 'pipeline.yaml');
    const pipeline = parseDocument(await readFile(pipelinePath, 'utf8'));
    pipeline.setIn(['tools', 'command'], fixtureServerCommand('healthy'));
    await writeFile(pipelinePath, pipeline.toString());

    const { code, stdout, stderr } = await run('adapt', '--server', server.path, '--rules-only', ...WINDOW);

    expect({ code, stderr }).toEqual({ code: 0, stderr: '' });
    const { reports } = z.object({ reports: z.object({ json: z.string(), markdown: z.string() }) }).parse(JSON.parse(stdout));
    await expect(Promise.all([access(reports.json), access(reports.markdown)])).resolves.toBeDefined();
  });
});
