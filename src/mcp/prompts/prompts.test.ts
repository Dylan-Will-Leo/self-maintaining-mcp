import { describe, expect, it } from 'vitest';
import { loadAdaptContextFixture, loadAdaptSettingsFixture } from '../../../test/fixtures.js';
import type { Analyser, ModelStep } from '../analyser.js';
import { createChainingPatternsAnalyser } from '../analysers/chaining-patterns.js';
import { createInputInjectionAnalyser } from '../analysers/input-injection.js';
import { createMissingToolsAnalyser } from '../analysers/missing-tools.js';
import { createOverusedToolsAnalyser } from '../analysers/overused-tools.js';
import { createPromptInjectionAnalyser } from '../analysers/prompt-injection.js';
import { createToolConfusionAnalyser } from '../analysers/tool-confusion.js';
import { createToolNamingAnalyser } from '../analysers/tool-naming.js';
import { createToolOverlapAnalyser } from '../analysers/tool-overlap.js';
import { createUsageAnomalyAnalyser } from '../analysers/usage-anomaly.js';
import { computeSignals } from '../signals.js';
import { DATA_RULES } from '../../shared/index.js';
import { OUTPUT_RULES, RULE_FINDINGS_KEY } from './shared.js';

const settings = await loadAdaptSettingsFixture();

type WithModelStep = Analyser & { readonly modelStep: ModelStep };

const ANALYSERS: readonly WithModelStep[] = [
  createToolNamingAnalyser(),
  createToolOverlapAnalyser(),
  createOverusedToolsAnalyser(settings.analysers['overused-tools']),
  createToolConfusionAnalyser(settings.analysers['tool-confusion']),
  createChainingPatternsAnalyser(settings.analysers['chaining-patterns']),
  createMissingToolsAnalyser(),
  createPromptInjectionAnalyser(settings.analysers['prompt-injection'], settings.report),
  createUsageAnomalyAnalyser(settings.analysers['usage-anomaly']),
  createInputInjectionAnalyser(settings.analysers['input-injection']),
].flatMap((analyser) => (analyser.modelStep === undefined ? [] : [{ ...analyser, modelStep: analyser.modelStep }]));

const cases = ANALYSERS.map((analyser) => [analyser.name, analyser] as const);

const systemMessage = async ({ modelStep }: WithModelStep): Promise<string> => {
  const keys = [...Object.keys(modelStep.prompt.data), ...(modelStep.prompt.mode === 'hybrid' ? [RULE_FINDINGS_KEY] : [])];
  const [system] = await modelStep.prompt.template.formatMessages(Object.fromEntries(keys.map((key) => [key, `<${key}>`])));
  return system?.text ?? '';
};

describe('analyser prompts', () => {
  it('prompts_everyAnalyserWithAModelStep_isCovered', () => {
    expect(ANALYSERS).toHaveLength(9);
  });

  it.each(cases)('prompt_%s_belongsToItsAnalyserAndHasAVersion', (name, analyser) => {
    expect(analyser.modelStep.prompt.analyser).toBe(name);
    expect(analyser.modelStep.prompt.version).toBeGreaterThanOrEqual(1);
  });

  it.each(cases)('prompt_%s_keepsTheSharedDataAndOutputRules', async (_, analyser) => {
    const system = await systemMessage(analyser);

    expect(system).toContain(DATA_RULES);
    expect(system).toContain(OUTPUT_RULES);
  });

  it.each(cases)('prompt_%s_mentionsRuleFindingsOnlyWhenHybrid', async (_, analyser) => {
    const messages = (await analyser.modelStep.prompt.template.formatMessages(
      Object.fromEntries([...Object.keys(analyser.modelStep.prompt.data), RULE_FINDINGS_KEY].map((key) => [key, 'x'])),
    )).map((m) => m.text).join('\n');

    if (analyser.modelStep.prompt.mode === 'hybrid') {
      expect(messages).toContain(`<data name="${RULE_FINDINGS_KEY}">`);
    } else {
      expect(messages).not.toMatch(/rule/i);
    }
  });

  it.each(cases)('prompt_%s_describesExactlyTheDataBlocksItsModelStepSends', async (_, analyser) => {
    const ctx = await loadAdaptContextFixture({ mcp: 'healthy', config: 'healthy', logs: 'healthy', withSource: true });

    const input = analyser.modelStep.input(ctx, computeSignals(ctx.events), []);

    expect(Object.keys(analyser.modelStep.prompt.data).sort()).toEqual(Object.keys(input).sort());
  });

  it.each(cases)('prompt_%s_systemMessageMatchesItsSnapshot', async (name, analyser) => {
    await expect(await systemMessage(analyser)).toMatchFileSnapshot(`./__snapshots__/${name}.md`);
  });
});
