import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseObservationLog } from '../src/api/index.js';
import { createProcessToolLister } from '../src/code-factory/index.js';
import { loadServerFolder, serverFolderPaths } from '../src/pipeline/index.js';
import { DemoOutNotEmpty, setUpDemo } from './demo-setup.js';
import { connectClient, createMcpFixture, readAdaptSettingsDefaults } from './fixtures.js';

const git = async (cwd: string, ...args: readonly string[]) => (await promisify(execFile)('git', args, { cwd })).stdout.trim();
const TIMEOUT_MS = 60_000;

describe('setUpDemo', () => {
  let out: string;

  beforeEach(async () => {
    out = join(await mkdtemp(join(tmpdir(), 'demo-')), 'demo');
  });

  afterEach(async () => {
    await rm(join(out, '..'), { recursive: true, force: true });
  });

  it('setUpDemo_emptyOut_writesAServerFolderThatLoads', async () => {
    const { server, repo } = await setUpDemo(out);

    const folder = await loadServerFolder(server, { readFile: (path) => readFile(path, 'utf8'), defaults: await readAdaptSettingsDefaults() });

    expect(server).toBe(join(out, 'servers', 'orders'));
    expect(repo).toBe(join(out, 'repos', 'orders-mcp'));
    expect(folder.pipeline.repo).toBe(repo);
  }, TIMEOUT_MS);

  it('setUpDemo_emptyOut_leavesTheRepoCleanOnMainWithOneCommit', async () => {
    const { repo } = await setUpDemo(out);

    expect(await git(repo, 'branch', '--show-current')).toBe('main');
    expect(await git(repo, 'status', '--porcelain')).toBe('');
    expect(await git(repo, 'rev-list', '--count', 'HEAD')).toBe('1');
  }, TIMEOUT_MS);

  it('setUpDemo_emptyOut_seedsTheUsageLogAndOneV1SpecObservation', async () => {
    const { server } = await setUpDemo(out);
    const paths = serverFolderPaths(server);

    expect(await readFile(paths.usageLog, 'utf8')).toBe(await readFile(new URL('../fixtures/logs/overused-tool.jsonl', import.meta.url), 'utf8'));
    const observations = parseObservationLog(await readFile(paths.observationLog, 'utf8'));
    expect(observations).toEqual([expect.objectContaining({ kind: 'spec', collector: 'spec-source', spec: await readFile(new URL('../fixtures/api/v1/openapi.yaml', import.meta.url), 'utf8') })]);
  }, TIMEOUT_MS);

  it('setUpDemo_toolsCommand_listsTheLooseSchemaTools', async () => {
    const { server, repo } = await setUpDemo(out);
    const folder = await loadServerFolder(server, { readFile: (path) => readFile(path, 'utf8'), defaults: await readAdaptSettingsDefaults() });
    const expected = (await (await connectClient(await createMcpFixture('loose-schema'))).listTools()).tools.map((tool) => tool.name);

    const tools = await createProcessToolLister({ command: folder.pipeline.tools.command, rules: folder.settings.analysers['secret-exposure'] }).listTools(repo);

    expect(tools.map((tool) => tool.name).sort()).toEqual(expected.sort());
  }, TIMEOUT_MS);

  it('setUpDemo_nonEmptyOut_refusesAndWritesNothing', async () => {
    await mkdir(out, { recursive: true });
    await writeFile(join(out, 'keep.txt'), 'mine');

    await expect(setUpDemo(out)).rejects.toThrow(DemoOutNotEmpty);
    expect(await readFile(join(out, 'keep.txt'), 'utf8')).toBe('mine');
  });
});
