import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { describe, expect, it } from 'vitest';
import healthyTools from '../../../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import { collectFixtureObservations, FIXTURE_COLLECTED_AT } from '../../../test/fake-api.js';
import { createFakeModel, type FakeModel, unusedModel } from '../../../test/fake-model.js';
import { loadApiFixture, loadBindingsFixture, loadLlmFixture, loadSpecSettingsFixture } from '../../../test/fixtures.js';
import { createMemoryDeadLetterSink, type MemoryDeadLetterSink } from '../../shared/index.js';
import { loadSpec, type Observation, runSpecAgent, type SpecContext, type TrafficObservation } from '../index.js';
import { createUndocumentedOperationsAnalyser } from './undocumented-operations.js';

const settings = await loadSpecSettingsFixture();
const HISTORY = 'GET /orders/{}/history';

type ReportOptions = { readonly model?: BaseChatModel; readonly deadLetters?: MemoryDeadLetterSink; readonly minCalls?: number };

const reportFor = async (observations: readonly Observation[], options: ReportOptions = {}) => {
  const spec = await loadSpec(await loadApiFixture('v1'));
  const ctx: SpecContext = { server: 'orders', before: spec, after: spec, observations, bindings: await loadBindingsFixture('v1'), tools: healthyTools.tools };
  const section = settings.analysers['undocumented-operations'];
  return runSpecAgent(ctx, {
    settings,
    analysers: [createUndocumentedOperationsAnalyser({ ...section, minCalls: options.minCalls ?? section.minCalls })],
    clock: () => FIXTURE_COLLECTED_AT,
    model: options.model ?? createFakeModel(),
    deadLetters: options.deadLetters ?? createMemoryDeadLetterSink(),
  });
};

const someTraffic = (status: number, count: number, path = '/orders/{}/export'): TrafficObservation => ({
  kind: 'traffic',
  collector: 'gateway-logs',
  hour: '2026-10-25T10:00:00.000Z',
  method: 'get',
  path,
  status,
  count,
  p95Ms: 80,
});

const undocumentedPath = () => collectFixtureObservations('v1', { gateway: 'undocumented-path' });

describe('undocumentedOperationsAnalyser', () => {
  it('analyse_undocumentedPathGateway_reportsOneLowFindingOnTheHistoryPath', async () => {
    const report = await reportFor(await undocumentedPath(), { model: unusedModel() });

    expect(report.skipped).toEqual([]);
    expect(report.findings.filter((f) => f.method === 'rules')).toEqual([
      expect.objectContaining({
        analyser: 'undocumented-operations',
        category: 'coverage',
        urgency: 'low',
        confidence: 1,
        target: { kind: 'operation', name: HISTORY },
        title: '`GET /orders/{}/history` answered 48 calls in the gateway logs, but no operation in the spec matches it.',
        evidence: [{ source: 'traffic', ref: `gateway-logs ${HISTORY}`, detail: '48 calls (200: 48), first 2026-10-25T00:00:00.000Z, last 2026-10-25T23:00:00.000Z' }],
        suggestion: "Ask the API's owner to document `GET /orders/{}/history`. Don't call it from a tool until the spec does.",
      }),
    ]);
  });

  it('analyse_healthyGateway_reportsNothing', async () => {
    const report = await reportFor(await collectFixtureObservations('v1', { gateway: 'healthy' }), { model: unusedModel() });

    expect(report.findings).toEqual([]);
  });

  it('analyse_pathSeenOnlyWith404_reportsNothing', async () => {
    const report = await reportFor([someTraffic(404, 500)], { model: unusedModel() });

    expect(report.findings).toEqual([]);
  });

  it('analyse_fewerCallsThanMinCalls_reportsNothing', async () => {
    const report = await reportFor([someTraffic(200, 19)], { model: unusedModel(), minCalls: 20 });

    expect(report.findings).toEqual([]);
  });

  it('analyse_minCallsWithOne2xx_reportsIt', async () => {
    const report = await reportFor([someTraffic(404, 19), someTraffic(200, 1)], { model: createFakeModel(), minCalls: 20 });

    expect(report.findings.map((f) => [f.method, f.target.name])).toEqual([['rules', 'GET /orders/{}/export']]);
  });
});

describe('undocumentedOperationsAnalyser model step', () => {
  const blockSent = (model: FakeModel, block: string) => {
    const human = model.callsFor('undocumented-operations')[0]?.messages.at(-1)?.text ?? '';
    const text = new RegExp(`<data name="${block}">\\n(.*?)\\n</data>`, 's').exec(human)?.[1];
    return text === undefined ? undefined : (JSON.parse(text) as unknown);
  };

  it('modelStep_undocumentedPath_yieldsTheRuleFindingAndOneLowModelFinding', async () => {
    const model = createFakeModel({ 'undocumented-operations': await loadLlmFixture('undocumented-operations', 'valid') });
    const deadLetters = createMemoryDeadLetterSink();

    const report = await reportFor(await undocumentedPath(), { model, deadLetters });

    expect(deadLetters.deadLetters).toEqual([]);
    expect(report.findings.map((f) => [f.method, f.target, f.urgency])).toEqual([
      ['rules', { kind: 'operation', name: HISTORY }, 'low'],
      ['model', { kind: 'operation', name: HISTORY }, 'low'],
    ]);
    expect(report.findings[1]).toMatchObject({ analyser: 'undocumented-operations', category: 'coverage', confidence: settings.model.findingConfidence });
  });

  it('modelStep_undocumentedPath_sendsThePathItsDocumentedNeighboursAndEveryTool', async () => {
    const model = createFakeModel();

    await reportFor(await undocumentedPath(), { model });

    expect(blockSent(model, 'undocumented')).toEqual([{ target: HISTORY, method: 'get', path: '/orders/{}/history', count: 48, statuses: { '200': 48 } }]);
    expect(blockSent(model, 'neighbours')).toEqual([
      expect.objectContaining({ target: 'listOrders', method: 'get', path: '/orders' }),
      expect.objectContaining({ target: 'getOrder', method: 'get', path: '/orders/{orderId}' }),
      expect.objectContaining({ target: 'deleteOrder', method: 'delete', path: '/orders/{orderId}' }),
      expect.objectContaining({ target: 'createRefund', method: 'post', path: '/orders/{orderId}/refunds' }),
    ]);
    expect(blockSent(model, 'tools')).toContainEqual(expect.objectContaining({ name: 'get_order', operations: ['getOrder'] }));
  });

  it('modelStep_malformedOutputAfterRepair_isAModelDeadLetterAndTheRuleFindingStays', async () => {
    const model = createFakeModel({ 'undocumented-operations': await loadLlmFixture('undocumented-operations', 'malformed') });
    const deadLetters = createMemoryDeadLetterSink();

    const report = await reportFor(await undocumentedPath(), { model, deadLetters });

    expect(model.callsFor('undocumented-operations')).toHaveLength(2);
    expect(report.findings.map((f) => f.method)).toEqual(['rules']);
    expect(deadLetters.deadLetters).toEqual([expect.objectContaining({ analyser: 'undocumented-operations', method: 'model', attempts: 2, promptVersion: 1 })]);
  });

  it.each([
    ['ADocumentedOperation', { target: 'getOrder' }, 'target getOrder is not one of the allowed targets'],
    ['APathTheRulesDidNotReport', { target: 'GET /orders/{}/export' }, 'target GET /orders/{}/export is not one of the allowed targets'],
    ['AnUrgencyAboveLow', { urgency: 'medium' }, 'urgency medium is not one of the allowed urgencies'],
  ])('modelStep_findingWith%s_isRejectedAsInvalidOutput', async (_, change, reason) => {
    const valid = (await loadLlmFixture('undocumented-operations', 'valid')) as { findings: object[] };
    const deadLetters = createMemoryDeadLetterSink();
    const model = createFakeModel({ 'undocumented-operations': { findings: [{ ...valid.findings[0], ...change }] } });

    const report = await reportFor(await undocumentedPath(), { model, deadLetters });

    expect(report.findings.map((f) => f.method)).toEqual(['rules']);
    expect(deadLetters.deadLetters[0]?.reason).toContain(reason);
  });

  it('modelStep_noUndocumentedPath_makesNoModelCall', async () => {
    const deadLetters = createMemoryDeadLetterSink();

    await reportFor(await collectFixtureObservations('v1', { gateway: 'healthy' }), { model: unusedModel(), deadLetters });

    expect(deadLetters.deadLetters).toEqual([]);
  });
});
