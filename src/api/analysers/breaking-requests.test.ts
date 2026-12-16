import { describe, expect, it } from 'vitest';
import { unusedModel } from '../../../test/fake-model.js';
import { createMemoryDeadLetterSink } from '../../shared/index.js';
import healthyTools from '../../../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import { loadApiFixture, loadBindingsFixture, loadSpecSettingsFixture } from '../../../test/fixtures.js';
import { type ApiSpec, loadSpec, runSpecAgent, type SpecContext } from '../index.js';
import { createBreakingRequestsAnalyser } from './breaking-requests.js';

const settings = await loadSpecSettingsFixture();

const NOW = new Date('2026-11-09T10:00:00.000Z');
const load = async (name: string) => loadSpec(await loadApiFixture(name));
const v1With = async (from: string | RegExp, to: string) => loadSpec((await loadApiFixture('v1')).replace(from, to));

const REFUND_BODY = '/paths/~1orders~1{orderId}~1refunds/post/requestBody';
const REFUND_SCHEMA = `${REFUND_BODY}/content/application~1json/schema`;

const reportFor = async (after: ApiSpec | string, options: { before?: ApiSpec; bindingsFrom?: string } = {}) => {
  const ctx: SpecContext = {
    server: 'orders',
    before: options.before ?? (await load('v1')),
    after: typeof after === 'string' ? await load(after) : after,
    observations: [],
    bindings: await loadBindingsFixture(options.bindingsFrom ?? 'v1'),
    tools: healthyTools.tools,
  };
  return runSpecAgent(ctx, { settings, analysers: [createBreakingRequestsAnalyser(settings.analysers['breaking-requests'])], clock: () => NOW, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() });
};

describe('breakingRequestsAnalyser', () => {
  it('analyse_requiredBodyFieldAdded_reportsOneCriticalFindingNamingTheTool', async () => {
    const report = await reportFor('v2-required-field');

    expect(report.skipped).toEqual([]);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      analyser: 'breaking-requests',
      category: 'compatibility',
      urgency: 'critical',
      confidence: 1,
      method: 'rules',
      target: { kind: 'operation', name: 'createRefund' },
      title: 'Body field `reason` is now required. `create_refund` doesn\'t send it.',
      evidence: [
        { source: 'spec', ref: `${REFUND_SCHEMA}/properties/reason`, detail: 'added, required' },
        { source: 'config', ref: 'api-bindings.yaml', detail: '`create_refund` calls `createRefund`' },
      ],
      suggestion: 'Add a required `reason` parameter to `create_refund` and pass it through.',
    });
  });

  it('analyse_requiredParameterOnUnboundOperation_reportsMediumUrgency', async () => {
    const report = await reportFor('v2-unbound-change', { bindingsFrom: 'v2-unbound-change' });

    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      urgency: 'medium',
      target: { kind: 'operation', name: 'deleteOrder' },
      title: 'Query parameter `reason` is now required. No tool calls it.',
      evidence: [{ source: 'spec', ref: '/paths/~1orders~1{orderId}/delete/parameters/query/reason', detail: 'added, required' }],
      suggestion: 'Nothing to change: no tool calls it.',
    });
  });

  it.each(['v1', 'v2-new-field', 'v2-enum-changes'])('analyse_%s_reportsNothing', async (fixture) => {
    const report = await reportFor(fixture);

    expect(report.skipped).toEqual([]);
    expect(report.findings).toEqual([]);
  });

  it('analyse_requestEnumValueRemoved_reportsEnumRemovedEvidence', async () => {
    const after = await v1With('enum: [open, shipped, refunded]\n          example: open', 'enum: [open, shipped]\n          example: open');

    const report = await reportFor(after);

    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      urgency: 'critical',
      target: { kind: 'operation', name: 'listOrders' },
      title: 'Query parameter `status` no longer accepts `"refunded"`. `list_orders` may still send it.',
      evidence: [
        { source: 'spec', ref: '/paths/~1orders/get/parameters/query/status/schema/enum', detail: 'enum value `"refunded"` removed' },
        { source: 'config', ref: 'api-bindings.yaml', detail: '`list_orders` calls `listOrders`' },
      ],
      suggestion: 'Drop `"refunded"` from `status` in `list_orders`.',
    });
  });

  it('analyse_bodyFieldTypeChangedAndParameterRemoved_reportsOneEvidenceEntryPerChange', async () => {
    const text = (await loadApiFixture('v1')).replace(/(amountCents:\n {18})type: integer/, '$1type: string').replace(/ {8}- name: limit\n( {10}.*\n)+/, '');
    const after = await loadSpec(text);

    const report = await reportFor(after);

    expect(report.findings.map((f) => [f.target.name, f.evidence.filter((e) => e.source === 'spec').map((e) => [e.ref, e.detail])])).toEqual([
      ['listOrders', [['/paths/~1orders/get/parameters/query/limit', 'removed']]],
      ['createRefund', [[`${REFUND_SCHEMA}/properties/amountCents/type`, 'type `"integer"` → `"string"`']]],
    ]);
    expect(report.findings[1]?.title).toBe('Body field `amountCents` changed type from `"integer"` to `"string"`. `create_refund` sends the old type.');
  });

  it('analyse_bodyBecameRequired_reportsTheBody', async () => {
    const before = await v1With('requestBody:\n        required: true', 'requestBody:\n        required: false');

    const report = await reportFor('v1', { before });

    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      target: { kind: 'operation', name: 'createRefund' },
      title: 'Request body is now required. `create_refund` doesn\'t send it.',
      evidence: [{ source: 'spec', ref: REFUND_BODY, detail: 'now required' }, { source: 'config' }],
      suggestion: 'Make `create_refund` always send a request body.',
    });
  });

  it('analyse_requiredBodyAdded_reportsTheBody', async () => {
    const before = await v1With(/ {6}requestBody:\n( {8}.*\n)+/, '');

    const report = await reportFor('v1', { before });

    expect(report.findings[0]).toMatchObject({
      target: { kind: 'operation', name: 'createRefund' },
      evidence: [{ source: 'spec', ref: REFUND_BODY, detail: 'added, required' }, { source: 'config' }],
    });
  });
});
