import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeEmbeddings } from '../../test/fake-embeddings.js';
import { createFakeGitHub } from '../../test/fake-github.js';
import { createFakeModel } from '../../test/fake-model.js';
import {
  createRepoFixture,
  createServerFolderFixture,
  fixtureToolLister,
  loadApiFixture,
  loadReportFixture,
  loadSpecReportFixture,
  loadSpecSettingsFixture,
  readAdaptSettingsDefaults,
  type RepoFixture,
} from '../../test/fixtures.js';
import { type CodeFactoryDepsInput, createCodeFactoryDeps } from './deps.js';
import { loadServerFolder, type ServerFolder } from './server-folder.js';

const ENV = {
  OPENROUTER_API_KEY: 'fake-openrouter-key',
  ADAPT_MODEL_ANALYSER: 'fake/analyser',
  ADAPT_MODEL_CODER: 'fake/coder',
  ADAPT_MODEL_TESTER: 'fake/tester',
  ADAPT_MODEL_REVIEWER: 'fake/reviewer',
  ADAPT_MODEL_PRICES: JSON.stringify({ 'fake/coder': { input: 3, output: 15 }, 'fake/tester': { input: 1, output: 2 }, 'fake/reviewer': { input: 1, output: 2 } }),
};

describe('createCodeFactoryDeps', () => {
  const cleanups: RepoFixture[] = [];
  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((fixture) => fixture.cleanup()));
  });

  async function loadFolder(): Promise<ServerFolder> {
    const repo = await createRepoFixture({ mcp: 'healthy', config: 'healthy', api: 'v1' });
    cleanups.push(repo);
    const server = await createServerFolderFixture('orders', repo.path);
    cleanups.push(server);
    return loadServerFolder(server.path, { readFile: (path) => readFile(path, 'utf8'), defaults: await readAdaptSettingsDefaults() });
  }

  const input = (env: Readonly<Record<string, string>> = ENV): CodeFactoryDepsInput => ({
    env,
    run: () => Promise.reject(new Error('no commands in this test')),
    fetch: () => Promise.reject(new Error('no network in tests')),
    clock: () => new Date('2026-10-01T00:00:00.000Z'),
    sleep: () => Promise.resolve(),
    readFile: (path) => readFile(path, 'utf8'),
    memoryDir: join(import.meta.dirname, '../../memory'),
    createToolLister: () => fixtureToolLister,
    createModel: () => createFakeModel(),
    createEmbeddings: () => createFakeEmbeddings(),
    createGitHubClient: () => createFakeGitHub(),
  });

  it('createCodeFactoryDeps_specialists_shareTheCoderPrice', async () => {
    const deps = await createCodeFactoryDeps(await loadFolder(), { reports: [await loadReportFixture('loose-schema')], dryRun: true }, input());

    expect(deps.prices['tool-design']).toEqual({ input: 3, output: 15 });
    expect(deps.prices['api-coverage']).toEqual({ input: 3, output: 15 });
    expect(deps.prices.tester).toEqual({ input: 1, output: 2 });
    expect(deps.models['tool-design']).toBe(deps.models['access-control']);
  });

  it('createCodeFactoryDeps_maxCost_overridesThePipelineBudget', async () => {
    const folder = await loadFolder();

    const fromConfig = await createCodeFactoryDeps(folder, { reports: [], dryRun: true }, input());
    const overridden = await createCodeFactoryDeps(folder, { reports: [], dryRun: true, maxCostUsd: 0.5 }, input());

    expect(fromConfig.budget).toEqual({ maxWorkItems: 10, maxReviewRounds: 3, maxCostUsd: 5 });
    expect(overridden.budget).toEqual({ maxWorkItems: 10, maxReviewRounds: 3, maxCostUsd: 0.5 });
  });

  it('createCodeFactoryDeps_noEmbeddingModel_hasNoWorkHistory', async () => {
    const deps = await createCodeFactoryDeps(await loadFolder(), { reports: [], dryRun: true }, input());

    expect(deps.history).toBeUndefined();
  });

  it('createCodeFactoryDeps_embeddingModel_tracesToTheWorkHistory', async () => {
    const deps = await createCodeFactoryDeps(await loadFolder(), { reports: [], dryRun: true }, input({ ...ENV, ADAPT_MODEL_EMBEDDING: 'fake/embedding' }));

    try {
      expect(deps.history).toBeDefined();
      expect(deps.traces).toBe(deps.history);
    } finally {
      deps.history?.close();
    }
  });

  it('createCodeFactoryDeps_adaptReport_passesTheEventsInItsWindow', async () => {
    const folder = await loadFolder();
    const report = await loadReportFixture('loose-schema');

    const deps = await createCodeFactoryDeps(folder, { reports: [report], dryRun: true }, input());

    expect(deps.adapt.events.length).toBeGreaterThan(0);
    expect(deps.adapt.events.every((event) => event.ts >= report.window.from && Date.parse(event.ts) < Date.parse(report.window.to))).toBe(true);
    expect(deps.api).toBeUndefined();
  });

  it('createCodeFactoryDeps_specReport_passesTheNewestSpecObservationAndSpecSettings', async () => {
    const folder = await loadFolder();
    const spec = await loadApiFixture('v2-removed-endpoint');
    await writeFile(join(folder.dir, 'observations.jsonl'), `${JSON.stringify({ kind: 'spec', collector: 'spec-source', collectedAt: '2026-09-30T00:00:00.000Z', origin: 'ci', ref: 'abc', spec })}\n`);

    const deps = await createCodeFactoryDeps(folder, { reports: [await loadSpecReportFixture('v2-removed-endpoint')], dryRun: true }, input());

    expect(deps.api).toEqual({ spec, settings: await loadSpecSettingsFixture() });
    expect(deps.adapt.events).toEqual([]);
  });

  it('createCodeFactoryDeps_dryRun_ignoresGitHubToken', async () => {
    let tokens = 0;
    const deps = await createCodeFactoryDeps(await loadFolder(), { reports: [], dryRun: true }, {
      ...input({ ...ENV, GITHUB_TOKEN: 'fake-github-token' }),
      createGitHubClient: () => {
        tokens += 1;
        return createFakeGitHub();
      },
    });

    expect(tokens).toBe(0);
    expect(await deps.github.openPullRequest({ repo: 'acme/orders-mcp', base: 'main', branch: 'code-factory/x', title: 't', body: 'b' })).toBe('dry-run:code-factory/x');
  });
});
