import { describe, expect, it } from 'vitest';
import { createFakeModel } from '../../../test/fake-model.js';
import { loadAdaptContextFixture, loadLlmFixture, loadAdaptSettingsFixture } from '../../../test/fixtures.js';
import { type AdaptContext, createMemoryDeadLetterSink, findingId, runAdapt } from '../index.js';
import { createToolNamingAnalyser } from './tool-naming.js';

const settings = await loadAdaptSettingsFixture();

const clock = () => new Date('2026-10-01T00:00:00.000Z');

const contextWithMcp = (mcp: string) => loadAdaptContextFixture({ mcp, config: 'healthy', logs: 'healthy' });

async function run(ctx: AdaptContext, response?: unknown) {
  const model = createFakeModel(response === undefined ? {} : { 'tool-naming': response });
  const deadLetters = createMemoryDeadLetterSink();
  const report = await runAdapt(ctx, { settings, analysers: [createToolNamingAnalyser()], clock, model, deadLetters });
  const prompt = model.callsFor('tool-naming')[0]?.messages.map((m) => m.text).join('\n') ?? '';
  return { report, deadLetters: deadLetters.deadLetters, calls: model.callsFor('tool-naming').length, prompt };
}

describe('tool-naming', () => {
  it('runAdapt_poorlyLabelledWithValidResponse_givesOneModelFindingForData', async () => {
    const { report } = await run(await contextWithMcp('poorly-labelled'), await loadLlmFixture('tool-naming', 'valid'));

    expect(report.findings).toEqual([
      {
        id: findingId('tool-naming', { kind: 'tool', name: 'data' }, 'model'),
        analyser: 'tool-naming',
        category: 'optimisation',
        method: 'model',
        urgency: 'low',
        confidence: 0.7,
        target: { kind: 'tool', name: 'data' },
        title: 'The name data says nothing about what the tool does',
        evidence: [
          {
            source: 'tools',
            ref: 'data',
            detail: 'named data, but its description is "Get one order by its id." and the other tools follow <verb>_orders',
          },
        ],
        suggestion: 'Rename data to get_order, so it matches list_orders and create_refund.',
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
    const { report, deadLetters } = await run(await contextWithMcp('poorly-labelled'), await loadLlmFixture('tool-naming', 'malformed'));

    expect(report.findings).toEqual([]);
    expect(deadLetters).toEqual([expect.objectContaining({ analyser: 'tool-naming', reason: expect.stringMatching(/cancel_order/) })]);
  });

  it('runAdapt_poorlyLabelled_promptHoldsEveryToolDefinitionAndNoRules', async () => {
    const ctx = await contextWithMcp('poorly-labelled');

    const { prompt } = await run(ctx);

    for (const tool of ctx.tools) {
      expect(prompt).toContain(`"name":"${tool.name}"`);
      expect(prompt).toContain(JSON.stringify(tool.description));
    }
    expect(prompt).toContain('"orderId":{');
    expect(prompt).not.toMatch(/rule/i);
  });

  it('runAdapt_noTools_doesNotApplyAndMakesNoCall', async () => {
    const { report, calls } = await run({ ...(await contextWithMcp('healthy')), tools: [] });

    expect(calls).toBe(0);
    expect(report.skipped).toEqual([{ analyser: 'tool-naming', reason: 'does not apply' }]);
  });
});
