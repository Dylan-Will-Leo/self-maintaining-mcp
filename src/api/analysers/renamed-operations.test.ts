import { describe, expect, it } from 'vitest';
import healthyTools from '../../../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import { loadApiFixture, loadBindingsFixture, loadSpecSettingsFixture } from '../../../test/fixtures.js';
import { type ApiSpec, loadSpec, runSpecAgent, type SpecAnalyser, type SpecContext } from '../index.js';
import { createRemovedOperationsAnalyser } from './removed-operations.js';
import { createRenamedOperationsAnalyser } from './renamed-operations.js';

const settings = await loadSpecSettingsFixture();

const NOW = new Date('2026-11-09T10:00:00.000Z');
const load = async (name: string) => loadSpec(await loadApiFixture(name));

const reportFor = async (after: string | ApiSpec, options: { bindings?: SpecContext['bindings']; analysers?: readonly SpecAnalyser[] } = {}) => {
  const ctx: SpecContext = {
    server: 'orders',
    before: await load('v1'),
    after: typeof after === 'string' ? await load(after) : after,
    observations: [],
    bindings: options.bindings ?? (await loadBindingsFixture('v1')),
    tools: healthyTools.tools,
  };
  return runSpecAgent(ctx, { settings, analysers: options.analysers ?? [createRenamedOperationsAnalyser(settings.analysers['renamed-operations'])], clock: () => NOW });
};

const movedTo = async (path: string) =>
  loadSpec((await loadApiFixture('v1')).replace(/^ {2}\/orders:$/m, `  ${path}:`).replace('operationId: listOrders', 'operationId: listPurchases'));

const listOrdersMovedTo = async (path: string) => loadSpec((await loadApiFixture('v1')).replace(/^ {2}\/orders:$/m, `  ${path}:`));

const withPathParameterRenamed = async () =>
  loadSpec((await loadApiFixture('v1')).replaceAll('/orders/{orderId}', '/orders/{id}').replace('name: orderId', 'name: id'));

const v2Fixtures = [
  'v2-added-endpoint',
  'v2-auth-changed',
  'v2-changed-type',
  'v2-deprecated-endpoint',
  'v2-enum-changes',
  'v2-new-field',
  'v2-removed-endpoint',
  'v2-removed-response-field',
  'v2-renamed-operation',
  'v2-required-field',
  'v2-unbound-change',
];

const withoutListOrders = async () => ({ bindings: (await loadBindingsFixture('v1')).bindings.filter((b) => b.tool !== 'list_orders') });

describe('renamedOperationsAnalyser', () => {
  it('analyse_renamedInPlace_reportsOneCriticalFindingNamingTheToolAndNewId', async () => {
    const report = await reportFor('v2-renamed-operation');

    expect(report.skipped).toEqual([]);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      analyser: 'renamed-operations',
      category: 'compatibility',
      urgency: 'critical',
      confidence: 1,
      method: 'rules',
      target: { kind: 'operation', name: 'listOrders' },
      evidence: [
        { source: 'spec', ref: '/paths/~1orders/get/operationId', detail: '"listOrders" → "searchOrders"' },
        { source: 'config', ref: 'api-bindings.yaml', detail: '`list_orders` calls `listOrders`' },
      ],
    });
    expect(report.findings[0]?.title).toContain('`list_orders`');
    expect(report.findings[0]?.title).toContain('`searchOrders`');
    expect(report.findings[0]?.suggestion).toMatch(/api-bindings\.yaml.*`searchOrders`/);
  });

  it('analyse_renamedInPlaceWithNoBoundTool_reportsMediumUrgency', async () => {
    const report = await reportFor('v2-renamed-operation', { bindings: await withoutListOrders() });

    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]?.urgency).toBe('medium');
    expect(report.findings[0]?.evidence.map((e) => e.source)).toEqual(['spec']);
  });

  it('analyse_operationMovedOneSegment_reportsACandidateRelatedToTheRemoval', async () => {
    const after = await movedTo('/purchases');

    const report = await reportFor(after, { analysers: [createRenamedOperationsAnalyser(settings.analysers['renamed-operations']), createRemovedOperationsAnalyser(settings.analysers['removed-operations'])] });

    const renamed = report.findings.filter((f) => f.analyser === 'renamed-operations');
    const removed = report.findings.find((f) => f.analyser === 'removed-operations');
    expect(renamed).toHaveLength(1);
    expect(renamed[0]).toMatchObject({
      urgency: 'critical',
      confidence: 0.6,
      target: { kind: 'operation', name: 'listOrders' },
      evidence: [
        { source: 'spec', ref: '/paths/~1orders/get', detail: 'removed' },
        { source: 'spec', ref: '/paths/~1purchases/get', detail: 'added as `listPurchases`' },
        { source: 'config', ref: 'api-bindings.yaml', detail: '`list_orders` calls `listOrders`' },
      ],
    });
    expect(renamed[0]?.related).toEqual([removed?.id]);
    expect(removed?.related).toEqual([renamed[0]?.id]);
    expect(renamed[0]?.suggestion).toMatch(/before removing/i);
  });

  it('analyse_movedCandidateWithNoBoundTool_reportsMediumUrgency', async () => {
    const report = await reportFor(await movedTo('/purchases'), { bindings: await withoutListOrders() });

    expect(report.findings.map((f) => [f.urgency, f.confidence])).toEqual([['medium', 0.6]]);
  });

  it('analyse_operationMovedToADifferentPathShape_reportsNothing', async () => {
    expect((await reportFor(await movedTo('/v2/purchases'))).findings).toEqual([]);
  });

  it('analyse_v1AgainstItself_reportsNothing', async () => {
    expect((await reportFor('v1')).findings).toEqual([]);
  });

  it('analyse_removedOrAddedEndpointAlone_reportsNothing', async () => {
    for (const fixture of ['v2-removed-endpoint', 'v2-added-endpoint']) {
      expect((await reportFor(fixture)).findings).toEqual([]);
    }
  });

  it('analyse_movedKeepingOperationId_reportsOneCriticalFindingNamingTheToolAndNewPath', async () => {
    const report = await reportFor(await listOrdersMovedTo('/purchases'), { analysers: [createRenamedOperationsAnalyser(settings.analysers['renamed-operations']), createRemovedOperationsAnalyser(settings.analysers['removed-operations'])] });

    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      analyser: 'renamed-operations',
      category: 'compatibility',
      urgency: 'critical',
      confidence: 1,
      method: 'rules',
      target: { kind: 'operation', name: 'listOrders' },
      evidence: [
        { source: 'spec', ref: '/paths/~1purchases/get', detail: '"GET /orders" → "GET /purchases"' },
        { source: 'config', ref: 'api-bindings.yaml', detail: '`list_orders` calls `listOrders`' },
      ],
    });
    expect(report.findings[0]?.title).toContain('`list_orders`');
    expect(report.findings[0]?.title).toContain('`GET /purchases`');
    expect(report.findings[0]?.suggestion).toContain('`GET /purchases`');
  });

  it('analyse_movedKeepingOperationIdWithNoBoundTool_reportsMediumUrgency', async () => {
    const report = await reportFor(await listOrdersMovedTo('/purchases'), { bindings: await withoutListOrders() });

    expect(report.findings.map((f) => [f.urgency, f.confidence])).toEqual([['medium', 1]]);
    expect(report.findings[0]?.evidence.map((e) => e.source)).toEqual(['spec']);
  });

  it('analyse_methodChangedKeepingOperationId_saysSoInTheTitle', async () => {
    const after = await loadSpec((await loadApiFixture('v1')).replace(/(\/orders:\n {4})get:/, '$1post:'));

    const report = await reportFor(after);

    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]?.title).toContain('changed method');
    expect(report.findings[0]?.evidence[0]?.detail).toBe('"GET /orders" → "POST /orders"');
  });

  it('analyse_pathParameterRenamedOnly_reportsNothing', async () => {
    expect((await reportFor(await withPathParameterRenamed())).findings).toEqual([]);
  });

  it.each(v2Fixtures)('analyse_%s_reportsNoMovedFinding', async (fixture) => {
    const report = await reportFor(fixture);

    expect(report.findings.filter((f) => f.evidence.some((e) => / → "[A-Z]+ \//.test(e.detail)))).toEqual([]);
  });
});
