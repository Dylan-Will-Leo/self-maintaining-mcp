import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { describe, expect, it } from 'vitest';
import { createFakeModel, type FakeModel, unusedModel } from '../../../test/fake-model.js';
import { createMemoryDeadLetterSink, type MemoryDeadLetterSink } from '../../shared/index.js';
import healthyTools from '../../../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import { loadApiFixture, loadBindingsFixture, loadLlmFixture, loadSpecSettingsFixture } from '../../../test/fixtures.js';
import { loadSpec, runSpecAgent, type SpecContext } from '../index.js';
import { createNewOperationsAnalyser } from './new-operations.js';

const settings = await loadSpecSettingsFixture();

const NOW = new Date('2026-11-09T10:00:00.000Z');
const load = async (name: string) => loadSpec(await loadApiFixture(name));

type ReportOptions = { readonly model?: BaseChatModel; readonly deadLetters?: MemoryDeadLetterSink };

const reportFor = async (after: string, options: ReportOptions = {}) => {
  const ctx: SpecContext = {
    server: 'orders',
    before: await load('v1'),
    after: await load(after),
    observations: [],
    bindings: await loadBindingsFixture('v1'),
    tools: healthyTools.tools,
  };
  return runSpecAgent(ctx, {
    settings,
    analysers: [createNewOperationsAnalyser(settings.analysers['new-operations'])],
    clock: () => NOW,
    model: options.model ?? createFakeModel(),
    deadLetters: options.deadLetters ?? createMemoryDeadLetterSink(),
  });
};

describe('newOperationsAnalyser', () => {
  it('analyse_addedEndpoint_reportsOneLowFinding', async () => {
    const report = await reportFor('v2-added-endpoint');

    expect(report.skipped).toEqual([]);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      analyser: 'new-operations',
      category: 'coverage',
      urgency: 'low',
      confidence: 1,
      method: 'rules',
      target: { kind: 'operation', name: 'cancelOrder' },
      evidence: [{ source: 'spec', ref: '/paths/~1orders~1{orderId}~1cancel/post', detail: 'POST /orders/{orderId}/cancel: Cancel an open order' }],
    });
    expect(report.findings[0]?.suggestion).toMatch(/tool/i);
  });

  it.each(['v1', 'v2-required-field', 'v2-unbound-change'])('analyse_%s_reportsNothing', async (fixture) => {
    expect((await reportFor(fixture)).findings).toEqual([]);
  });
});

describe('newOperationsAnalyser model step', () => {
  const blockSent = (model: FakeModel, block: string) => {
    const human = model.callsFor('new-operations')[0]?.messages.at(-1)?.text ?? '';
    const text = new RegExp(`<data name="${block}">\\n(.*?)\\n</data>`, 's').exec(human)?.[1];
    return text === undefined ? undefined : (JSON.parse(text) as unknown);
  };

  it('modelStep_v2AddedEndpoint_yieldsTheRuleFindingAndOneLowModelFinding', async () => {
    const model = createFakeModel({ 'new-operations': await loadLlmFixture('new-operations', 'valid') });
    const deadLetters = createMemoryDeadLetterSink();

    const report = await reportFor('v2-added-endpoint', { model, deadLetters });

    expect(deadLetters.deadLetters).toEqual([]);
    expect(report.findings.map((f) => [f.method, f.target.name, f.urgency])).toEqual([
      ['rules', 'cancelOrder', 'low'],
      ['model', 'cancelOrder', 'low'],
    ]);
    expect(report.findings[1]).toMatchObject({ analyser: 'new-operations', category: 'coverage', confidence: settings.model.findingConfidence });
    expect(report.findings[1]?.suggestion).toContain('`cancel_order`');
  });

  it('modelStep_v2AddedEndpoint_sendsTheAddedOperationAndEveryToolWithItsBindings', async () => {
    const model = createFakeModel();

    await reportFor('v2-added-endpoint', { model });

    expect(blockSent(model, 'added')).toEqual([
      expect.objectContaining({
        target: 'cancelOrder',
        method: 'post',
        path: '/orders/{orderId}/cancel',
        summary: 'Cancel an open order',
        parameters: ['path orderId'],
        responseFields: expect.arrayContaining(['200 orderId', '200 status']),
      }),
    ]);
    expect(blockSent(model, 'tools')).toEqual(healthyTools.tools.map((tool): unknown => expect.objectContaining({ name: tool.name, description: tool.description })));
    expect(blockSent(model, 'tools')).toContainEqual(expect.objectContaining({ name: 'create_refund', operations: ['getOrder', 'createRefund'] }));
  });

  it('modelStep_malformedOutputAfterRepair_isAModelDeadLetterAndTheRuleFindingStays', async () => {
    const model = createFakeModel({ 'new-operations': await loadLlmFixture('new-operations', 'malformed') });
    const deadLetters = createMemoryDeadLetterSink();

    const report = await reportFor('v2-added-endpoint', { model, deadLetters });

    expect(model.callsFor('new-operations')).toHaveLength(2);
    expect(report.findings.map((f) => f.method)).toEqual(['rules']);
    expect(deadLetters.deadLetters).toEqual([expect.objectContaining({ analyser: 'new-operations', method: 'model', attempts: 2, promptVersion: 1 })]);
  });

  it.each([
    ['AnOperationThatWasNotAdded', { target: 'getOrder' }, 'target getOrder is not one of the allowed targets'],
    ['AnUrgencyAboveLow', { urgency: 'high' }, 'urgency high is not one of the allowed urgencies'],
  ])('modelStep_findingWith%s_isRejectedAsInvalidOutput', async (_, change, reason) => {
    const valid = (await loadLlmFixture('new-operations', 'valid')) as { findings: object[] };
    const deadLetters = createMemoryDeadLetterSink();

    const report = await reportFor('v2-added-endpoint', { model: createFakeModel({ 'new-operations': { findings: [{ ...valid.findings[0], ...change }] } }), deadLetters });

    expect(report.findings.map((f) => f.method)).toEqual(['rules']);
    expect(deadLetters.deadLetters[0]?.reason).toContain(reason);
  });

  it.each(['v1', 'v2-new-field'])('modelStep_%s_makesNoModelCall', async (fixture) => {
    const deadLetters = createMemoryDeadLetterSink();

    await reportFor(fixture, { model: unusedModel(), deadLetters });

    expect(deadLetters.deadLetters).toEqual([]);
  });
});
