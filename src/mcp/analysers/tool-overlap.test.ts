import { describe, expect, it } from 'vitest';
import { createFakeModel } from '../../../test/fake-model.js';
import { loadAdaptContextFixture, loadLlmFixture, loadAdaptSettingsFixture } from '../../../test/fixtures.js';
import { type AdaptContext, createMemoryDeadLetterSink, findingId, runAdapt } from '../index.js';
import { createToolOverlapAnalyser } from './tool-overlap.js';

const settings = await loadAdaptSettingsFixture();

const clock = () => new Date('2026-10-01T00:00:00.000Z');

const contextWithMcp = (mcp: string) => loadAdaptContextFixture({ mcp, config: 'healthy', logs: 'healthy' });

async function run(ctx: AdaptContext, response?: unknown) {
  const model = createFakeModel(response === undefined ? {} : { 'tool-overlap': response });
  const deadLetters = createMemoryDeadLetterSink();
  const report = await runAdapt(ctx, { settings, analysers: [createToolOverlapAnalyser()], clock, model, deadLetters });
  const prompt = model.callsFor('tool-overlap')[0]?.messages.map((m) => m.text).join('\n') ?? '';
  return { report, deadLetters: deadLetters.deadLetters, calls: model.callsFor('tool-overlap').length, prompt };
}

describe('tool-overlap', () => {
  it('runAdapt_poorlyLabelledWithValidResponse_givesOneModelFindingOnFetchOrders', async () => {
    const { report } = await run(await contextWithMcp('poorly-labelled'), await loadLlmFixture('tool-overlap', 'valid'));

    expect(report.findings).toEqual([
      {
        id: findingId('tool-overlap', { kind: 'tool', name: 'fetch_orders' }, 'model'),
        analyser: 'tool-overlap',
        category: 'optimisation',
        method: 'model',
        urgency: 'medium',
        confidence: 0.7,
        target: { kind: 'tool', name: 'fetch_orders' },
        title: 'fetch_orders duplicates list_orders',
        evidence: [
          {
            source: 'tools',
            ref: 'fetch_orders, list_orders',
            detail: 'both list orders filtered by status with limit and cursor paging, and both are read-only',
          },
        ],
        suggestion: "Merge fetch_orders into list_orders, keeping fetch_orders' field descriptions, then remove fetch_orders.",
        related: [],
      },
    ]);
  });

  it('runAdapt_healthyWithEmptyResponse_makesOneCallAndGivesNoFindings', async () => {
    const { report, deadLetters, calls } = await run(await contextWithMcp('healthy'));

    expect(calls).toBe(1);
    expect(report.findings).toEqual([]);
    expect(deadLetters).toEqual([]);
  });

  it('runAdapt_malformedResponse_givesNoFindingsAndDeadLettersTheStep', async () => {
    const { report, deadLetters } = await run(await contextWithMcp('poorly-labelled'), await loadLlmFixture('tool-overlap', 'malformed'));

    expect(report.findings).toEqual([]);
    expect(deadLetters).toEqual([expect.objectContaining({ analyser: 'tool-overlap', reason: expect.stringMatching(/suggestion/) })]);
  });

  it('runAdapt_poorlyLabelled_promptHoldsEveryToolDefinitionWithAnnotationsAndNoRules', async () => {
    const ctx = await contextWithMcp('poorly-labelled');

    const { prompt } = await run(ctx);

    for (const tool of ctx.tools) {
      expect(prompt).toContain(`"name":"${tool.name}"`);
      expect(prompt).toContain(JSON.stringify(tool.description));
    }
    expect(prompt).toContain('"annotations":{"readOnlyHint":true}');
    expect(prompt).toContain('"cursor":{');
    expect(prompt).not.toMatch(/rule/i);
  });

  it('runAdapt_oneTool_doesNotApplyAndMakesNoCall', async () => {
    const ctx = await contextWithMcp('healthy');

    const { report, calls } = await run({ ...ctx, tools: ctx.tools.slice(0, 1) });

    expect(calls).toBe(0);
    expect(report.skipped).toEqual([{ analyser: 'tool-overlap', reason: 'does not apply' }]);
  });
});
