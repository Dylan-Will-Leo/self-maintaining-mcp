import { describe, expect, it } from 'vitest';
import healthyTools from '../../../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import { loadApiFixture, loadBindingsFixture, loadSpecSettingsFixture } from '../../../test/fixtures.js';
import { RULE_FINDINGS_KEY, usesRuleFindings } from '../../shared/index.js';
import { loadSpec } from '../load-spec.js';
import { phase1SpecAnalysers } from '../analysers/index.js';
import { createChangelogReviewAnalyser } from '../analysers/changelog-review.js';
import { createUndocumentedOperationsAnalyser } from '../analysers/undocumented-operations.js';
import type { SpecAnalyser, SpecModelStep } from '../spec-analyser.js';
import { computeSpecDelta } from '../spec-delta.js';
import { checkBindings } from '../tool-bindings.js';
import { CHANGELOG_OUTPUT_RULES, SPEC_DATA_RULES, SPEC_OUTPUT_RULES } from './shared.js';

const settings = await loadSpecSettingsFixture();

type WithModelStep = SpecAnalyser & { readonly modelStep: SpecModelStep };

const ANALYSERS: readonly WithModelStep[] = [
  ...phase1SpecAnalysers(settings),
  createUndocumentedOperationsAnalyser(settings.analysers['undocumented-operations']),
  createChangelogReviewAnalyser(settings.analysers['changelog-review']),
].flatMap((analyser) =>
  analyser.modelStep === undefined ? [] : [{ ...analyser, modelStep: analyser.modelStep }],
);

const cases = ANALYSERS.map((analyser) => [analyser.name, analyser] as const);

const keysOf = ({ prompt }: SpecModelStep) => [...Object.keys(prompt.data), ...(usesRuleFindings(prompt.mode) ? [RULE_FINDINGS_KEY] : [])];

const systemMessage = async ({ modelStep }: WithModelStep): Promise<string> => {
  const [system] = await modelStep.prompt.template.formatMessages(Object.fromEntries(keysOf(modelStep).map((key) => [key, `<${key}>`])));
  return system?.text ?? '';
};

describe('spec analyser prompts', () => {
  it('prompts_everyAnalyserWithAModelStep_isCovered', () => {
    expect(ANALYSERS.map((a) => a.name)).toEqual(['renamed-operations', 'new-operations', 'new-fields', 'undocumented-operations', 'changelog-review']);
  });

  it.each(cases)('prompt_%s_belongsToItsAnalyserAndHasAVersion', (name, analyser) => {
    expect(analyser.modelStep.prompt.analyser).toBe(name);
    expect(analyser.modelStep.prompt.version).toBeGreaterThanOrEqual(1);
  });

  it.each(cases)('prompt_%s_keepsTheSpecDataAndOutputRules', async (_, analyser) => {
    const system = await systemMessage(analyser);

    expect(system).toContain(SPEC_DATA_RULES);
    expect(system).toContain(analyser.name === 'changelog-review' ? CHANGELOG_OUTPUT_RULES : SPEC_OUTPUT_RULES);
  });

  it.each(cases)('prompt_%s_describesExactlyTheDataBlocksItsModelStepSends', async (_, analyser) => {
    const [before, after] = await Promise.all([loadApiFixture('v1').then(loadSpec), loadApiFixture('v2-renamed-operation').then(loadSpec)]);
    const ctx = { server: 'orders', before, after, observations: [], bindings: await loadBindingsFixture('v1'), tools: healthyTools.tools };
    const delta = computeSpecDelta(before, after, checkBindings(ctx.bindings, before, ctx.tools));

    const input = analyser.modelStep.input(ctx, delta, [], { probes: [], traffic: [] });

    expect(Object.keys(analyser.modelStep.prompt.data).sort()).toEqual(Object.keys(input).sort());
  });

  it.each(cases)('prompt_%s_systemMessageMatchesItsSnapshot', async (name, analyser) => {
    await expect(await systemMessage(analyser)).toMatchFileSnapshot(`./__snapshots__/${name}.md`);
  });
});
