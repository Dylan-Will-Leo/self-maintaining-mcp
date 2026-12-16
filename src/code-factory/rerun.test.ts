import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { unusedModel } from '../../test/fake-model.js';
import {
  createRepoFixture,
  fixtureToolLister,
  loadAdaptSettingsFixture,
  loadApiFixture,
  loadReportFixture,
  loadSpecReportFixture,
  loadSpecSettingsFixture,
  loadUsageLogFixture,
} from '../../test/fixtures.js';
import type { Finding } from '../shared/index.js';
import { buildWorkItems } from './intake.js';
import { compareRerun, rerunAnalysers } from './rerun.js';

const looseSchema = await loadReportFixture('loose-schema');
const [workItem] = buildWorkItems([looseSchema]).workItems;
if (workItem === undefined) expect.fail('reports/loose-schema.json gives no work item');
const [toolSchema] = workItem.findings;
if (toolSchema === undefined) expect.fail('the loose-schema work item has no finding');

const leakedSecret = await loadReportFixture('leaked-secret');
const [secretWorkItem] = buildWorkItems([leakedSecret]).workItems;
if (secretWorkItem === undefined) expect.fail('reports/leaked-secret.json gives no work item');
const deps = { server: 'orders', tools: fixtureToolLister, adapt: { settings: await loadAdaptSettingsFixture(), model: unusedModel(), events: await loadUsageLogFixture('healthy') }, window: leakedSecret.window, clock: () => new Date('2026-10-01T00:00:00.000Z') };

const aFinding = (overrides: Partial<Finding> = {}): Finding => ({ ...toolSchema, ...overrides });

const logsOnly = aFinding({
  id: 'logs0000000000aa',
  analyser: 'unused-tools',
  evidence: [{ source: 'logs', ref: 'list_orders', detail: 'no calls in the window' }],
});

describe('compareRerun', () => {
  it('compareRerun_findingGone_leavesNothing', () => {
    expect(compareRerun(workItem, [])).toEqual({ analysers: ['tool-schema'], remaining: [], toConfirm: [] });
  });

  it.each([
    ['SameFinding', toolSchema],
    ['NewFindingOnTarget', aFinding({ id: 'new0000000000000', title: 'list_orders has 1 schema problem' })],
  ])('compareRerun_%s_isRemaining', (_, finding) => {
    expect(compareRerun(workItem, [finding]).remaining).toEqual([finding.id]);
  });

  it('compareRerun_findingOnOtherTarget_isIgnored', () => {
    expect(compareRerun(workItem, [aFinding({ id: 'other00000000000', target: { kind: 'tool', name: 'get_order' } })]).remaining).toEqual([]);
  });

  it('compareRerun_logsOnlyFindingStillReported_isExemptAndToConfirm', () => {
    const logsWorkItem = { ...workItem, findings: [logsOnly] };

    expect(compareRerun(logsWorkItem, [logsOnly])).toEqual({ analysers: ['unused-tools'], remaining: [], toConfirm: [logsOnly.id] });
  });

  it('compareRerun_logsOnlyFindingGone_leavesNothingToConfirm', () => {
    expect(compareRerun({ ...workItem, findings: [logsOnly] }, [])).toEqual({ analysers: ['unused-tools'], remaining: [], toConfirm: [] });
  });

  it('compareRerun_logsAndToolsEvidence_isNotExempt', () => {
    const mixed = aFinding({ evidence: [...toolSchema.evidence, ...logsOnly.evidence] });

    expect(compareRerun({ ...workItem, findings: [mixed] }, [mixed])).toEqual({ analysers: ['tool-schema'], remaining: [mixed.id], toConfirm: [] });
  });
});

describe('rerunAnalysers', () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
  });

  const aLeakedSecretRepo = async (): Promise<string> => {
    const repo = await createRepoFixture({ mcp: 'leaked-secret', config: 'healthy' });
    cleanups.push(repo.cleanup);
    return repo.path;
  };

  it('rerunAnalysers_secretStillInSource_reportsItRemaining', async () => {
    const worktree = await aLeakedSecretRepo();

    expect(await rerunAnalysers(worktree, secretWorkItem, deps)).toEqual({ analysers: ['secret-exposure'], remaining: [secretWorkItem.findings[0]?.id], toConfirm: [] });
  });

  it('rerunAnalysers_secretRemovedFromSource_reportsNothingRemaining', async () => {
    const worktree = await aLeakedSecretRepo();
    const server = join(worktree, 'src/server.ts');
    await writeFile(server, (await readFile(server, 'utf8')).replace("export const PAYMENTS_KEY = 'fake-key-do-not-use-0000';\n", ''));

    expect((await rerunAnalysers(worktree, secretWorkItem, deps)).remaining).toEqual([]);
  });

  it('rerunAnalysers_secretOnlyInATestFile_readsNoTestFileAsSource', async () => {
    const worktree = await aLeakedSecretRepo();
    const server = join(worktree, 'src/server.ts');
    const content = await readFile(server, 'utf8');
    await writeFile(server, content.replace("export const PAYMENTS_KEY = 'fake-key-do-not-use-0000';\n", ''));
    await mkdir(join(worktree, 'src/__tests__'));
    await writeFile(join(worktree, 'src/__tests__/server.test.ts'), "const PAYMENTS_KEY = 'fake-key-do-not-use-0000';\n");
    await writeFile(join(worktree, 'src/server.test.ts'), "const PAYMENTS_KEY = 'fake-key-do-not-use-0000';\n");

    expect((await rerunAnalysers(worktree, secretWorkItem, deps)).remaining).toEqual([]);
  });
});

describe('rerunAnalysers with a spec report', () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
  });

  const specWorkItem = async (name: 'v2-removed-endpoint' | 'v2-renamed-operation' | 'v2-required-field') => {
    const [found] = buildWorkItems([await loadSpecReportFixture(name)]).workItems;
    if (found === undefined) expect.fail(`reports/api-${name}.json gives no work item`);
    return found;
  };

  const specDeps = async (name: string) => ({ ...deps, api: { spec: await loadApiFixture(name), settings: await loadSpecSettingsFixture() } });

  const anApiRepo = async (): Promise<string> => {
    const repo = await createRepoFixture({ mcp: 'healthy', config: 'healthy', api: 'v1' });
    cleanups.push(repo.cleanup);
    return repo.path;
  };

  const editBindings = async (worktree: string, edit: (bindings: string) => string) => {
    const path = join(worktree, 'api-bindings.yaml');
    await writeFile(path, edit(await readFile(path, 'utf8')));
  };

  it('rerunAnalysers_toolStillBoundToRemovedOperation_throwsNamingIt', async () => {
    const worktree = await anApiRepo();

    await expect(rerunAnalysers(worktree, await specWorkItem('v2-removed-endpoint'), await specDeps('v2-removed-endpoint'))).rejects.toThrow(/delete_order calls deleteOrder/);
  });

  it('rerunAnalysers_bindingToRemovedOperationDropped_reportsNothingRemaining', async () => {
    const worktree = await anApiRepo();
    await editBindings(worktree, (bindings) => bindings.replace('  - tool: delete_order\n    operations: [deleteOrder]\n', ''));

    expect(await rerunAnalysers(worktree, await specWorkItem('v2-removed-endpoint'), await specDeps('v2-removed-endpoint'))).toEqual({
      analysers: ['removed-operations'],
      remaining: [],
      toConfirm: [],
    });
  });

  it('rerunAnalysers_bindingStillNamesTheOldOperationId_throwsNamingIt', async () => {
    const worktree = await anApiRepo();

    await expect(rerunAnalysers(worktree, await specWorkItem('v2-renamed-operation'), await specDeps('v2-renamed-operation'))).rejects.toThrow(/list_orders calls listOrders/);
  });

  it('rerunAnalysers_bindingRepointedAtTheNewOperationId_reportsNothingRemaining', async () => {
    const worktree = await anApiRepo();
    await editBindings(worktree, (bindings) => bindings.replace('operations: [listOrders]', 'operations: [searchOrders]'));

    expect((await rerunAnalysers(worktree, await specWorkItem('v2-renamed-operation'), await specDeps('v2-renamed-operation'))).remaining).toEqual([]);
  });

  it('rerunAnalysers_requestChangeWithBindingsValid_reportsNothingRemaining', async () => {
    const worktree = await anApiRepo();

    expect((await rerunAnalysers(worktree, await specWorkItem('v2-required-field'), await specDeps('v2-required-field'))).remaining).toEqual([]);
  });

  it('rerunAnalysers_noNewSpec_throws', async () => {
    const worktree = await anApiRepo();

    await expect(rerunAnalysers(worktree, await specWorkItem('v2-required-field'), deps)).rejects.toThrow(/new API spec/);
  });
});
