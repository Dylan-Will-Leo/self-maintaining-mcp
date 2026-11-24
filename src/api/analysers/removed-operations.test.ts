import { describe, expect, it } from 'vitest';
import { unusedModel } from '../../../test/fake-model.js';
import { createMemoryDeadLetterSink } from '../../shared/index.js';
import healthyTools from '../../../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import { loadApiFixture, loadBindingsFixture, loadSpecSettingsFixture } from '../../../test/fixtures.js';
import { loadSpec, runSpecAgent, type SpecContext } from '../index.js';
import { createRemovedOperationsAnalyser } from './removed-operations.js';

const settings = await loadSpecSettingsFixture();

const NOW = new Date('2026-11-09T10:00:00.000Z');
const load = async (name: string) => loadSpec(await loadApiFixture(name));

const reportFor = async (after: string, bindings?: SpecContext['bindings']) => {
  const ctx: SpecContext = {
    server: 'orders',
    before: await load('v1'),
    after: await load(after),
    observations: [],
    bindings: bindings ?? (await loadBindingsFixture('v1')),
    tools: healthyTools.tools,
  };
  return runSpecAgent(ctx, { settings, analysers: [createRemovedOperationsAnalyser(settings.analysers['removed-operations'])], clock: () => NOW, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() });
};

describe('removedOperationsAnalyser', () => {
  it('analyse_removedEndpointWithABoundTool_reportsOneCriticalFindingNamingTheTool', async () => {
    const report = await reportFor('v2-removed-endpoint');

    expect(report.skipped).toEqual([]);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      analyser: 'removed-operations',
      category: 'compatibility',
      urgency: 'critical',
      confidence: 1,
      method: 'rules',
      target: { kind: 'operation', name: 'deleteOrder' },
      evidence: [
        { source: 'spec', ref: '/paths/~1orders~1{orderId}/delete', detail: 'removed' },
        { source: 'config', ref: 'api-bindings.yaml', detail: '`delete_order` calls `deleteOrder`' },
      ],
    });
    expect(report.findings[0]?.title).toContain('`delete_order`');
    expect(report.findings[0]?.suggestion).toMatch(/remove or rework `delete_order`/i);
  });

  it('analyse_removedEndpointWithNoBoundTool_reportsMediumUrgency', async () => {
    const bindings = {
      bindings: (await loadBindingsFixture('v1')).bindings.filter((b) => b.tool !== 'delete_order'),
    };

    const report = await reportFor('v2-removed-endpoint', bindings);

    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({ urgency: 'medium', target: { kind: 'operation', name: 'deleteOrder' } });
    expect(report.findings[0]?.evidence.map((e) => e.source)).toEqual(['spec']);
    expect(report.findings[0]?.suggestion).toMatch(/nothing to change/i);
  });

  it('analyse_v1AgainstItself_reportsNothing', async () => {
    expect((await reportFor('v1')).findings).toEqual([]);
  });

  it('analyse_renamedOperation_reportsNothing', async () => {
    const report = await reportFor('v2-renamed-operation');

    expect(report.skipped).toEqual([]);
    expect(report.findings).toEqual([]);
  });

  it('analyse_otherChanges_reportsNothing', async () => {
    for (const fixture of ['v2-added-endpoint', 'v2-required-field', 'v2-deprecated-endpoint']) {
      expect((await reportFor(fixture)).findings).toEqual([]);
    }
  });
});
