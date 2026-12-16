import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { describe, expect, it } from 'vitest';
import healthyTools from '../../../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import { createFakeModel, type FakeModel, unusedModel } from '../../../test/fake-model.js';
import { loadApiFixture, loadBindingsFixture, loadLlmFixture, loadSpecSettingsFixture } from '../../../test/fixtures.js';
import { createMemoryDeadLetterSink, type MemoryDeadLetterSink } from '../../shared/index.js';
import { type ApiSpec, loadSpec, runSpecAgent, type SpecAnalyser, type SpecContext } from '../index.js';
import { createRemovedOperationsAnalyser } from './removed-operations.js';
import { createRenamedOperationsAnalyser } from './renamed-operations.js';

const settings = await loadSpecSettingsFixture();

const NOW = new Date('2026-11-09T10:00:00.000Z');
const load = async (name: string) => loadSpec(await loadApiFixture(name));

type ReportOptions = {
  readonly bindings?: SpecContext['bindings'];
  readonly analysers?: readonly SpecAnalyser[];
  readonly model?: BaseChatModel;
  readonly deadLetters?: MemoryDeadLetterSink;
};

const reportFor = async (after: string | ApiSpec, options: ReportOptions = {}) => {
  const ctx: SpecContext = {
    server: 'orders',
    before: await load('v1'),
    after: typeof after === 'string' ? await load(after) : after,
    observations: [],
    bindings: options.bindings ?? (await loadBindingsFixture('v1')),
    tools: healthyTools.tools,
  };
  return runSpecAgent(ctx, {
    settings,
    analysers: options.analysers ?? [createRenamedOperationsAnalyser(settings.analysers['renamed-operations'])],
    clock: () => NOW,
    model: options.model ?? createFakeModel(),
    deadLetters: options.deadLetters ?? createMemoryDeadLetterSink(),
  });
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

describe('renamedOperationsAnalyser model step', () => {
  const pairingsSent = (model: FakeModel) => {
    const human = model.callsFor('renamed-operations')[0]?.messages.at(-1)?.text ?? '';
    const block = /<data name="pairings">\n(.*?)\n<\/data>/s.exec(human)?.[1];
    return block === undefined ? undefined : (JSON.parse(block) as unknown);
  };

  it('modelStep_v2RenamedOperation_yieldsTheRuleFindingAndTheModelFinding', async () => {
    const model = createFakeModel({ 'renamed-operations': await loadLlmFixture('renamed-operations', 'valid') });
    const deadLetters = createMemoryDeadLetterSink();

    const report = await reportFor('v2-renamed-operation', { model, deadLetters });

    expect(deadLetters.deadLetters).toEqual([]);
    expect(report.findings.map((f) => [f.method, f.target.name, f.urgency])).toEqual([
      ['rules', 'listOrders', 'critical'],
      ['model', 'listOrders', 'critical'],
    ]);
    expect(report.findings[1]).toMatchObject({ analyser: 'renamed-operations', category: 'compatibility', confidence: settings.model.findingConfidence, related: [report.findings[0]?.id] });
  });

  it('modelStep_v2RenamedOperation_sendsBothOperationsWithSummaryParametersAndResponseFields', async () => {
    const model = createFakeModel();

    await reportFor('v2-renamed-operation', { model });

    expect(pairingsSent(model)).toEqual([
      {
        target: 'listOrders',
        tools: ['list_orders'],
        was: expect.objectContaining({ key: 'GET /orders', operationId: 'listOrders', summary: 'List orders, one page at a time' }),
        now: [expect.objectContaining({ key: 'GET /orders', operationId: 'searchOrders' })],
      },
    ]);
    const [pairing] = pairingsSent(model) as [{ was: { parameters: string[]; responseFields: string[] } }];
    expect(pairing.was.parameters).toEqual(['query status', 'query limit', 'query cursor']);
    expect(pairing.was.responseFields).toEqual(expect.arrayContaining(['200 orders', '200 orders[].orderId', '200 nextCursor']));
  });

  it('modelStep_candidatePairing_sendsEveryCandidate', async () => {
    const model = createFakeModel();

    await reportFor(await movedTo('/purchases'), { model });

    expect(pairingsSent(model)).toEqual([
      expect.objectContaining({ target: 'listOrders', was: expect.objectContaining({ key: 'GET /orders' }), now: [expect.objectContaining({ key: 'GET /purchases', operationId: 'listPurchases' })] }),
    ]);
  });

  it('modelStep_malformedOutputAfterRepair_isAModelDeadLetterAndTheRuleFindingStays', async () => {
    const model = createFakeModel({ 'renamed-operations': await loadLlmFixture('renamed-operations', 'malformed') });
    const deadLetters = createMemoryDeadLetterSink();

    const report = await reportFor('v2-renamed-operation', { model, deadLetters });

    expect(model.callsFor('renamed-operations')).toHaveLength(2);
    expect(report.findings.map((f) => f.method)).toEqual(['rules']);
    expect(deadLetters.deadLetters).toEqual([expect.objectContaining({ analyser: 'renamed-operations', method: 'model', attempts: 2, promptVersion: 1 })]);
    expect(report.deadLetters).toEqual([expect.objectContaining({ analyser: 'renamed-operations', method: 'model' })]);
  });

  it('modelStep_targetTheRulesDidNotPair_isRejectedAsInvalidOutput', async () => {
    const invented = { findings: [{ ...((await loadLlmFixture('renamed-operations', 'valid')) as { findings: object[] }).findings[0], target: 'getOrder' }] };
    const deadLetters = createMemoryDeadLetterSink();

    const report = await reportFor('v2-renamed-operation', { model: createFakeModel({ 'renamed-operations': invented }), deadLetters });

    expect(report.findings.map((f) => f.method)).toEqual(['rules']);
    expect(deadLetters.deadLetters[0]?.reason).toContain('target getOrder is not one of the allowed targets');
  });

  it('modelStep_urgencyThePromptDoesNotList_isRejectedAsInvalidOutput', async () => {
    const lowered = { findings: [{ ...((await loadLlmFixture('renamed-operations', 'valid')) as { findings: object[] }).findings[0], urgency: 'low' }] };
    const deadLetters = createMemoryDeadLetterSink();

    const report = await reportFor('v2-renamed-operation', { model: createFakeModel({ 'renamed-operations': lowered }), deadLetters });

    expect(report.findings.map((f) => f.method)).toEqual(['rules']);
    expect(deadLetters.deadLetters[0]?.reason).toContain('urgency low is not one of the allowed urgencies');
  });

  it.each(['v1', 'v2-added-endpoint', 'v2-removed-endpoint', 'v2-new-field'])('modelStep_%s_makesNoModelCall', async (fixture) => {
    const deadLetters = createMemoryDeadLetterSink();

    await reportFor(fixture, { model: unusedModel(), deadLetters });

    expect(deadLetters.deadLetters).toEqual([]);
  });
});
