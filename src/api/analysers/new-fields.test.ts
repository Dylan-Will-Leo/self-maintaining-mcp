import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { describe, expect, it } from 'vitest';
import { createFakeModel, type FakeModel, unusedModel } from '../../../test/fake-model.js';
import { createMemoryDeadLetterSink, type MemoryDeadLetterSink } from '../../shared/index.js';
import healthyTools from '../../../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import { loadApiFixture, loadBindingsFixture, loadLlmFixture, loadSpecSettingsFixture } from '../../../test/fixtures.js';
import { type ApiSpec, loadSpec, runSpecAgent, type SpecContext } from '../index.js';
import { createNewFieldsAnalyser } from './new-fields.js';

const settings = await loadSpecSettingsFixture();

const NOW = new Date('2026-11-09T10:00:00.000Z');
const load = async (name: string) => loadSpec(await loadApiFixture(name));

type ReportOptions = { readonly model?: BaseChatModel; readonly deadLetters?: MemoryDeadLetterSink };

const reportFor = async (after: string | ApiSpec, bindings?: SpecContext['bindings'], options: ReportOptions = {}) => {
  const ctx: SpecContext = {
    server: 'orders',
    before: await load('v1'),
    after: typeof after === 'string' ? await load(after) : after,
    observations: [],
    bindings: bindings ?? (await loadBindingsFixture('v1')),
    tools: healthyTools.tools,
  };
  return runSpecAgent(ctx, {
    settings,
    analysers: [createNewFieldsAnalyser(settings.analysers['new-fields'])],
    clock: () => NOW,
    model: options.model ?? createFakeModel(),
    deadLetters: options.deadLetters ?? createMemoryDeadLetterSink(),
  });
};

describe('newFieldsAnalyser', () => {
  it('analyse_optionalParameterAdded_reportsOneLowFindingNamingTheField', async () => {
    const report = await reportFor('v2-new-field');

    expect(report.skipped).toEqual([]);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      analyser: 'new-fields',
      category: 'coverage',
      urgency: 'low',
      confidence: 1,
      method: 'rules',
      target: { kind: 'operation', name: 'listOrders' },
      evidence: [
        { source: 'spec', ref: '/paths/~1orders/get/parameters/query/currency', detail: 'added' },
        { source: 'config', ref: 'api-bindings.yaml', detail: '`list_orders` calls `listOrders`' },
      ],
    });
    expect(report.findings[0]?.title).toContain('`currency`');
    expect(report.findings[0]?.suggestion).toMatch(/`currency`.*`list_orders`/);
  });

  it('analyse_responseEnumValueRemoved_reportsFindingsSayingToDropTheValue', async () => {
    const report = await reportFor('v2-enum-changes');

    expect(report.skipped).toEqual([]);
    expect(report.findings.map((f) => f.target.name).sort()).toEqual(['getOrder', 'listOrders']);
    for (const finding of report.findings) {
      expect(finding.evidence[0]).toMatchObject({ source: 'spec', detail: 'enum value "refunded" removed' });
      expect(finding.evidence.filter((e) => e.source === 'spec')).toHaveLength(1);
      expect(finding.title).toContain('"refunded"');
      expect(finding.title).not.toContain('widened');
    }
  });

  it.each([
    ['getOrder', '`status`'],
    ['listOrders', '`orders[].status`'],
  ])('analyse_responseEnumValueRemovedFrom_%s_namesTheFieldByItsPath', async (operation, field) => {
    const finding = (await reportFor('v2-enum-changes')).findings.find((f) => f.target.name === operation);

    expect(finding?.title).toBe(`Operation \`${operation}\` changed: ${field} no longer returns "refunded".`);
    expect(finding?.suggestion).toContain(`Drop "refunded" from the ${field} enum and description`);
  });

  it('analyse_nestedResponseFieldAdded_namesTheFieldByItsPath', async () => {
    const text = (await loadApiFixture('v1')).replace(
      '        customer:\n          type: string\n          example: Fake Customer A',
      '        customer:\n          type: string\n          example: Fake Customer A\n        trackingUrl:\n          type: string',
    );

    const finding = (await reportFor(await loadSpec(text))).findings.find((f) => f.target.name === 'listOrders');

    expect(finding?.title).toBe('Operation `listOrders` changed: new `orders[].trackingUrl`.');
  });

  it('analyse_requestEnumValueAdded_reportsTheNewValue', async () => {
    const text = (await loadApiFixture('v1')).replace('enum: [open, shipped, refunded]\n          example: open', 'enum: [open, shipped, refunded, cancelled]\n          example: open');

    const report = await reportFor(await loadSpec(text));

    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      target: { kind: 'operation', name: 'listOrders' },
      evidence: [{ source: 'spec', ref: '/paths/~1orders/get/parameters/query/status/schema/enum', detail: 'enum value "cancelled" added' }, { source: 'config' }],
    });
  });

  it('analyse_unboundOperationWidened_reportsNothing', async () => {
    const bindings = { bindings: (await loadBindingsFixture('v1')).bindings.filter((b) => b.tool !== 'list_orders') };

    expect((await reportFor('v2-new-field', bindings)).findings).toEqual([]);
  });

  it.each(['v1', 'v2-required-field', 'v2-unbound-change', 'v2-changed-type', 'v2-removed-response-field', 'v2-added-endpoint'])(
    'analyse_%s_reportsNothing',
    async (fixture) => {
      expect((await reportFor(fixture)).findings).toEqual([]);
    },
  );
});

describe('newFieldsAnalyser model step', () => {
  const blockSent = (model: FakeModel, block: string) => {
    const human = model.callsFor('new-fields')[0]?.messages.at(-1)?.text ?? '';
    const text = new RegExp(`<data name="${block}">\\n(.*?)\\n</data>`, 's').exec(human)?.[1];
    return text === undefined ? undefined : (JSON.parse(text) as unknown);
  };

  it('modelStep_v2NewField_yieldsTheRuleFindingAndOneLowModelFinding', async () => {
    const model = createFakeModel({ 'new-fields': await loadLlmFixture('new-fields', 'valid') });
    const deadLetters = createMemoryDeadLetterSink();

    const report = await reportFor('v2-new-field', undefined, { model, deadLetters });

    expect(deadLetters.deadLetters).toEqual([]);
    expect(report.findings.map((f) => [f.method, f.target.name, f.urgency])).toEqual([
      ['rules', 'listOrders', 'low'],
      ['model', 'listOrders', 'low'],
    ]);
    expect(report.findings[1]).toMatchObject({ analyser: 'new-fields', category: 'coverage', confidence: settings.model.findingConfidence });
  });

  it('modelStep_v2NewField_sendsEachFieldWithItsOperationAndTheBoundToolsInputSchemas', async () => {
    const model = createFakeModel();

    await reportFor('v2-new-field', undefined, { model });

    expect(blockSent(model, 'fields')).toEqual([
      { target: 'listOrders', tools: ['list_orders'], fields: [{ field: 'currency', change: 'added', ref: '/paths/~1orders/get/parameters/query/currency' }] },
    ]);
    const listOrders = healthyTools.tools.find((t) => t.name === 'list_orders');
    expect(blockSent(model, 'tools')).toEqual([{ name: 'list_orders', description: listOrders?.description, inputSchema: listOrders?.inputSchema }]);
  });

  it('modelStep_malformedOutputAfterRepair_isAModelDeadLetterAndTheRuleFindingStays', async () => {
    const model = createFakeModel({ 'new-fields': await loadLlmFixture('new-fields', 'malformed') });
    const deadLetters = createMemoryDeadLetterSink();

    const report = await reportFor('v2-new-field', undefined, { model, deadLetters });

    expect(model.callsFor('new-fields')).toHaveLength(2);
    expect(report.findings.map((f) => f.method)).toEqual(['rules']);
    expect(deadLetters.deadLetters).toEqual([expect.objectContaining({ analyser: 'new-fields', method: 'model', attempts: 2, promptVersion: 1 })]);
  });

  it.each([
    ['AnOperationTheRulesDidNotReport', { target: 'getOrder' }, 'target getOrder is not one of the allowed targets'],
    ['AnUrgencyAboveLow', { urgency: 'high' }, 'urgency high is not one of the allowed urgencies'],
  ])('modelStep_findingWith%s_isRejectedAsInvalidOutput', async (_, change, reason) => {
    const valid = (await loadLlmFixture('new-fields', 'valid')) as { findings: object[] };
    const deadLetters = createMemoryDeadLetterSink();

    const report = await reportFor('v2-new-field', undefined, { model: createFakeModel({ 'new-fields': { findings: [{ ...valid.findings[0], ...change }] } }), deadLetters });

    expect(report.findings.map((f) => f.method)).toEqual(['rules']);
    expect(deadLetters.deadLetters[0]?.reason).toContain(reason);
  });

  it.each(['v1', 'v2-added-endpoint'])('modelStep_%s_makesNoModelCall', async (fixture) => {
    const deadLetters = createMemoryDeadLetterSink();

    await reportFor(fixture, undefined, { model: unusedModel(), deadLetters });

    expect(deadLetters.deadLetters).toEqual([]);
  });
});
