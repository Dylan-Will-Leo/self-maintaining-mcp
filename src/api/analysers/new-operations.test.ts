import { describe, expect, it } from 'vitest';
import { unusedModel } from '../../../test/fake-model.js';
import { createMemoryDeadLetterSink } from '../../shared/index.js';
import healthyTools from '../../../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import { loadApiFixture, loadBindingsFixture, loadSpecSettingsFixture } from '../../../test/fixtures.js';
import { loadSpec, runSpecAgent, type SpecContext } from '../index.js';
import { createNewOperationsAnalyser } from './new-operations.js';

const settings = await loadSpecSettingsFixture();

const NOW = new Date('2026-11-09T10:00:00.000Z');
const load = async (name: string) => loadSpec(await loadApiFixture(name));

const reportFor = async (after: string) => {
  const ctx: SpecContext = {
    server: 'orders',
    before: await load('v1'),
    after: await load(after),
    observations: [],
    bindings: await loadBindingsFixture('v1'),
    tools: healthyTools.tools,
  };
  return runSpecAgent(ctx, { settings, analysers: [createNewOperationsAnalyser(settings.analysers['new-operations'])], clock: () => NOW, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() });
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
