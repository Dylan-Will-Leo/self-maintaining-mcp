import { describe, expect, it } from 'vitest';
import { createFakeModel } from '../../../test/fake-model.js';
import { loadAdaptContextFixture, loadLlmFixture, loadAdaptSettingsFixture } from '../../../test/fixtures.js';
import { type AdaptContext, createMemoryDeadLetterSink, findingId, runAdapt } from '../index.js';
import { createMissingToolsAnalyser } from './missing-tools.js';

const settings = await loadAdaptSettingsFixture();

const clock = () => new Date('2026-10-01T00:00:00.000Z');

const contextWithLogs = (logs: string) => loadAdaptContextFixture({ mcp: 'healthy', config: 'healthy', logs });

async function run(ctx: AdaptContext, response?: unknown) {
  const model = createFakeModel(response === undefined ? {} : { 'missing-tools': response });
  const deadLetters = createMemoryDeadLetterSink();
  const report = await runAdapt(ctx, { settings, analysers: [createMissingToolsAnalyser()], clock, model, deadLetters });
  const prompt = model.callsFor('missing-tools')[0]?.messages.map((m) => m.text).join('\n') ?? '';
  return { report, deadLetters: deadLetters.deadLetters, calls: model.callsFor('missing-tools').length, prompt };
}

describe('missing-tools', () => {
  it('runAdapt_unknownToolWithValidResponse_givesOneModelFindingForCancelOrder', async () => {
    const { report } = await run(await contextWithLogs('unknown-tool'), await loadLlmFixture('missing-tools', 'valid'));

    expect(report.findings).toEqual([
      {
        id: findingId('missing-tools', { kind: 'tool', name: 'cancel_order' }, 'model'),
        analyser: 'missing-tools',
        category: 'optimisation',
        method: 'model',
        urgency: 'medium',
        confidence: 0.7,
        target: { kind: 'tool', name: 'cancel_order' },
        title: "Agents keep asking for cancel_order, which the server doesn't have",
        evidence: [{ source: 'logs', ref: 'cancel_order', detail: '10 unknown_tool calls from 2 users' }],
        suggestion: 'Add cancel_order(orderId) that cancels an open order, described as "Cancel an open order. Shipped orders need create_refund."',
        related: [],
      },
    ]);
  });

  it('runAdapt_healthyWithEmptyResponse_makesOneCallAndGivesNoFindings', async () => {
    const { report, deadLetters, calls } = await run(await contextWithLogs('healthy'));

    expect(calls).toBe(1);
    expect(report.findings).toEqual([]);
    expect(deadLetters).toEqual([]);
  });

  it('runAdapt_malformedResponse_givesNoFindingsAndDeadLettersTheStep', async () => {
    const { report, deadLetters } = await run(await contextWithLogs('unknown-tool'), await loadLlmFixture('missing-tools', 'malformed'));

    expect(report.findings).toEqual([]);
    expect(deadLetters).toEqual([expect.objectContaining({ analyser: 'missing-tools', reason: expect.stringMatching(/archive_order/) })]);
  });

  it('runAdapt_existingToolAsTarget_isInvalidOutput', async () => {
    const response = { findings: [{ target: 'get_order', urgency: 'low', title: 'x', evidence: [{ source: 'logs', ref: 'get_order', detail: 'x' }], suggestion: 'x' }] };

    const { deadLetters } = await run(await contextWithLogs('unknown-tool'), response);

    expect(deadLetters).toEqual([expect.objectContaining({ reason: expect.stringMatching(/get_order/) })]);
  });

  it('runAdapt_unknownTool_promptHoldsUnknownToolsWithCountsUsersAndDefinitionsButNoRules', async () => {
    const { prompt } = await run(await contextWithLogs('unknown-tool'));

    expect(prompt).toMatch(/<data name="unknown_tools">\n.*\{"calls":10,"name":"cancel_order","users":\["alice","support-bot"\]\}/);
    expect(prompt).toMatch(/<data name="tools">\n.*"name":"get_order"/);
    expect(prompt).not.toMatch(/rule/i);
  });
});
