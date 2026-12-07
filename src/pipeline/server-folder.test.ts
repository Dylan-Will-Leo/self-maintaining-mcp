import { readFile, rm, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createRepoFixture, createServerFolderFixture, readAdaptSettingsDefaults, type RepoFixture } from '../../test/fixtures.js';
import { InvalidServerFolder, loadServerFolder } from './index.js';

const readText = (path: string) => readFile(path, 'utf8');

describe('loadServerFolder', () => {
  const cleanups: RepoFixture[] = [];
  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((fixture) => fixture.cleanup()));
  });

  async function setUp(folder: string, repoOptions: Parameters<typeof createRepoFixture>[0] = { mcp: 'healthy', config: 'healthy', api: 'v1' }) {
    const repo = await createRepoFixture(repoOptions);
    cleanups.push(repo);
    const server = await createServerFolderFixture(folder, repo.path);
    cleanups.push(server);
    return { repo: repo.path, dir: server.path };
  }

  const load = async (dir: string) => loadServerFolder(dir, { readFile: readText, defaults: await readAdaptSettingsDefaults() });

  it('loadServerFolder_ordersFolder_loadsPipelineRepoAndSourceConfig', async () => {
    const { repo, dir } = await setUp('orders');

    const folder = await load(dir);

    expect(folder.dir).toBe(dir);
    expect(folder.pipeline).toMatchObject({ server: 'orders', repo, githubRepo: 'acme/orders-mcp', tools: { command: ['npx', 'tsx', 'src/stdio.ts'] } });
    expect(folder.repo.config.name).toBe('orders');
    expect(folder.repo.permissions.grants.length).toBeGreaterThan(0);
    expect(folder.repo.toolSnapshot).toBeDefined();
    expect(folder.repo.bindings).toBeDefined();
    expect(folder.repo.apiSnapshot).toContain('openapi:');
    expect(folder.sourceConfig?.probeTag).toBe('self-maintaining-mcp');
    expect(folder.settings.overrides).toEqual([]);
  });

  it('loadServerFolder_neighboursFile_loadsIt', async () => {
    const { dir } = await setUp('orders');
    await writeFile(join(dir, 'neighbours.yaml'), 'servers:\n  - name: billing-mcp\n    tools: [get_order]\n');

    expect((await load(dir)).neighbours).toEqual({ servers: [{ name: 'billing-mcp', tools: ['get_order'] }] });
  });

  it('loadServerFolder_invalidNeighboursFile_throwsNamingFile', async () => {
    const { dir } = await setUp('orders');
    await writeFile(join(dir, 'neighbours.yaml'), 'servers:\n  - tools: [get_order]\n');

    await expect(load(dir)).rejects.toThrow(`${join(dir, 'neighbours.yaml')}: servers.0.name`);
  });

  it('loadServerFolder_relativeRepo_resolvesAgainstFolder', async () => {
    const { repo, dir } = await setUp('orders');
    await writeFile(join(dir, 'pipeline.yaml'), (await readText(join(dir, 'pipeline.yaml'))).replace(repo, relative(dir, repo)));

    const folder = await load(dir);

    expect(folder.pipeline.repo).toBe(repo);
  });

  it('loadServerFolder_noApiFiles_leavesOptionalFieldsUndefined', async () => {
    const { dir } = await setUp('orders', { mcp: 'healthy', config: 'healthy' });
    await rm(join(dir, 'api.yaml'));

    const folder = await load(dir);

    expect(folder.sourceConfig).toBeUndefined();
    expect(folder.repo.bindings).toBeUndefined();
    expect(folder.repo.apiSnapshot).toBeUndefined();
    expect(folder.neighbours).toBeUndefined();
  });

  it('loadServerFolder_optimisationOverride_mergesOntoDefaults', async () => {
    const { dir } = await setUp('orders');
    await writeFile(join(dir, 'adapt.yaml'), 'analysers:\n  unused-tools:\n    minWindowDays: 21\n');

    const folder = await load(dir);

    expect(folder.settings.analysers['unused-tools'].minWindowDays).toBe(21);
    expect(folder.settings.overrides).toEqual([expect.objectContaining({ key: 'analysers.unused-tools.minWindowDays', value: '21' })]);
  });

  it('loadServerFolder_securityAnalyserDisabled_throwsNamingAdaptYaml', async () => {
    const { dir } = await setUp('invalid/security-override');

    const error = await load(dir).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(InvalidServerFolder);
    expect((error as InvalidServerFolder).file).toBe(join(dir, 'adapt.yaml'));
    expect((error as Error).message).toContain('a security analyser can only be disabled in config/adapt.yaml');
    expect((error as Error).cause).toBeInstanceOf(Error);
  });

  it('loadServerFolder_invalidPipeline_throwsNamingFileAndPath', async () => {
    const { dir } = await setUp('invalid/bad-pipeline');

    const error = await load(dir).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(InvalidServerFolder);
    expect((error as InvalidServerFolder).file).toBe(join(dir, 'pipeline.yaml'));
    expect((error as Error).message).toContain('tools.command');
  });

  it('loadServerFolder_missingPipeline_throwsNamingFile', async () => {
    const { dir } = await setUp('orders');
    await rm(join(dir, 'pipeline.yaml'));

    await expect(load(dir)).rejects.toThrow(`${join(dir, 'pipeline.yaml')}: missing`);
  });

  it('loadServerFolder_missingServerYaml_throwsNamingFile', async () => {
    const { repo, dir } = await setUp('orders');
    await rm(join(repo, 'server.yaml'));

    const error = await load(dir).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(InvalidServerFolder);
    expect((error as InvalidServerFolder).file).toBe(join(repo, 'server.yaml'));
  });

  it('loadServerFolder_invalidServerYaml_throwsNamingFileAndPath', async () => {
    const { repo, dir } = await setUp('orders');
    await writeFile(join(repo, 'server.yaml'), 'name: orders\ntransport: carrier-pigeon\n');

    await expect(load(dir)).rejects.toThrow(`${join(repo, 'server.yaml')}: transport`);
  });

  it('loadServerFolder_invalidApiYaml_wrapsInvalidApiInput', async () => {
    const { dir } = await setUp('orders');
    await writeFile(join(dir, 'api.yaml'), 'probeTag: "has spaces"\n');

    const error = await load(dir).catch((caught: unknown) => caught);

    expect((error as InvalidServerFolder).file).toBe(join(dir, 'api.yaml'));
    expect((error as Error).message).toContain('probeTag');
  });

  it('loadServerFolder_notYaml_throwsNamingFile', async () => {
    const { dir } = await setUp('orders');
    await writeFile(join(dir, 'pipeline.yaml'), 'server: [unclosed\n');

    await expect(load(dir)).rejects.toThrow(InvalidServerFolder);
  });

  it('loadServerFolder_serverNameMismatch_throwsNamingBothFiles', async () => {
    const { repo, dir } = await setUp('invalid/name-mismatch');

    const error = await load(dir).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(InvalidServerFolder);
    expect((error as InvalidServerFolder).file).toBe(join(dir, 'pipeline.yaml'));
    expect((error as Error).message).toContain(`server "payments" differs from ${join(repo, 'server.yaml')} name "orders"`);
  });
});
