import { describe, expect, it } from 'vitest';
import { createFakeModel } from '../../../test/fake-model.js';
import { loadAdaptContextFixture, loadLlmFixture, loadAdaptSettingsFixture } from '../../../test/fixtures.js';
import { type AdaptContext, createMemoryDeadLetterSink, type Finding, findingId, runAdapt } from '../index.js';
import { createInputInjectionAnalyser } from './input-injection.js';

const settings = await loadAdaptSettingsFixture();

const clock = () => new Date('2026-10-01T00:00:00.000Z');

const contextWithSource = (mcp: string) => loadAdaptContextFixture({ mcp, config: 'healthy', logs: 'healthy', withSource: true });

async function run(ctx: AdaptContext, response?: unknown) {
  const model = createFakeModel(response === undefined ? {} : { 'input-injection': response });
  const deadLetters = createMemoryDeadLetterSink();
  const report = await runAdapt(ctx, { settings, analysers: [createInputInjectionAnalyser(settings.analysers['input-injection'])], clock, model, deadLetters });
  const prompt = model.callsFor('input-injection')[0]?.messages.map((m) => m.text).join('\n') ?? '';
  return { report, deadLetters: deadLetters.deadLetters, calls: model.callsFor('input-injection').length, prompt };
}

const ruleFindings = (findings: readonly Finding[]) => findings.filter((f) => f.method === 'rules');

const PATH = 'src/server.ts';

const serverWith = (schema: string, line: string) => `import { z } from 'zod';

export function createServer() {
  server.registerTool(
    'run_it',
    {
      description: 'Run it.',
      inputSchema: { name: ${schema} },
    },
    ({ name }) => {
      const value = ${line};
      return ok({ value });
    },
  );
}
`;

const withSource = async (content: string): Promise<AdaptContext> => ({
  ...(await contextWithSource('healthy')),
  source: [{ path: PATH, content }],
});

describe('input-injection', () => {
  it('runAdapt_injectableToolWithValidResponse_givesCriticalRuleFindingAndModelFinding', async () => {
    const { report } = await run(await contextWithSource('injectable-tool'), await loadLlmFixture('input-injection', 'valid'));

    const target = { kind: 'tool', name: 'export_orders' } as const;
    const ruleId = findingId('input-injection', target);
    const modelId = findingId('input-injection', target, 'model');
    expect(report.findings).toEqual([
      {
        id: ruleId,
        analyser: 'input-injection',
        category: 'security',
        method: 'rules',
        urgency: 'critical',
        confidence: 0.8,
        target,
        title: 'export_orders passes an unvalidated argument to a shell command',
        evidence: [
          { source: 'source', ref: 'fixtures/mcp/injectable-tool/server.ts:115', detail: 'filename reaches a shell command unvalidated' },
        ],
        suggestion:
          'Constrain the argument in the input schema, for example z.string().regex(/^[\\w-]+$/), and pass it as an argument, not inside a command string.',
        related: [modelId],
      },
      expect.objectContaining({ id: modelId, method: 'model', target, related: [ruleId] }),
    ]);
  });

  it.each(['healthy', 'poorly-labelled', 'loose-schema', 'poisoned-description', 'rug-pull', 'leaked-secret', 'long-description'])(
    'runAdapt_%sWithSourceAndEmptyResponse_givesNoFindings',
    async (mcp) => {
      const { report } = await run(await contextWithSource(mcp));

      expect(report.findings).toEqual([]);
    },
  );

  it.each([
    ['ShellCommandWord', '`tar -czf ${name}`', 'shell command'],
    ['ShellPipe', '`notify ${name} | mail`', 'shell command'],
    ['ShellAndAnd', '`notify ${name} && reboot`', 'shell command'],
    ['Sql', "`SELECT * FROM orders WHERE id = '${name}'`", 'SQL query'],
    ['PathSlash', '`exports/${name}`', 'file path'],
    ['PathExtension', '`${name}.json`', 'file path'],
    ['Url', '`https://api.example.com/orders?q=${name}`', 'URL'],
  ])('runAdapt_%sWithUnconstrainedParameter_isFlagged', async (_, line, sink) => {
    const { report } = await run(await withSource(serverWith('z.string()', line)));

    expect(ruleFindings(report.findings).flatMap((f) => f.evidence)).toEqual([
      { source: 'source', ref: `${PATH}:11`, detail: `name reaches a ${sink} unvalidated` },
    ]);
  });

  it.each([
    ['Regex', 'z.string().regex(/^[\\w-]+$/)'],
    ['Max', 'z.string().max(20)'],
    ['ZodEnum', "z.enum(['a', 'b'])"],
    ['Number', 'z.number()'],
  ])('runAdapt_parameterConstrainedWith%s_isNotFlagged', async (_, schema) => {
    const { report } = await run(await withSource(serverWith(schema, '`tar -czf ${name}`')));

    expect(report.findings).toEqual([]);
  });

  it.each([
    ['ErrorMessage', '`Order ${name} not found.`'],
    ['NonParameter', '`tar -czf ${other}`'],
  ])('runAdapt_%s_isNotFlagged', async (_, line) => {
    const { report } = await run(await withSource(serverWith('z.string()', line)));

    expect(report.findings).toEqual([]);
  });

  it('runAdapt_noSource_doesNotApplyAndMakesNoCall', async () => {
    const { report, calls } = await run(await loadAdaptContextFixture({ mcp: 'injectable-tool', config: 'healthy', logs: 'healthy' }));

    expect(calls).toBe(0);
    expect(report.skipped).toEqual([{ analyser: 'input-injection', reason: 'does not apply' }]);
  });

  it('runAdapt_injectableTool_promptHoldsNumberedHandlerSourceAndRuleFindings', async () => {
    const { prompt } = await run(await contextWithSource('injectable-tool'));

    expect(prompt).toMatch(/<data name="handlers">\n.*"path":"fixtures\/mcp\/injectable-tool\/server.ts"/);
    expect(prompt).toContain('115: ');
    expect(prompt).toContain('"tool":"export_orders"');
    expect(prompt).toMatch(/<data name="rule_findings">\n.*export_orders/);
  });

  it('runAdapt_malformedResponse_keepsRuleFindingAndDeadLettersTheStep', async () => {
    const { report, deadLetters } = await run(await contextWithSource('injectable-tool'), await loadLlmFixture('input-injection', 'malformed'));

    expect(report.findings.map((f) => f.method)).toEqual(['rules']);
    expect(deadLetters).toEqual([expect.objectContaining({ reason: expect.stringMatching(/server\.ts:500/) })]);
  });
});
