import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { describe, expect, it } from 'vitest';
import healthyTools from '../../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import { collectFixtureObservations, FIXTURE_COLLECTED_AT } from '../../test/fake-api.js';
import { createFakeModel, inTurn, unusedModel } from '../../test/fake-model.js';
import { loadApiFixture, loadBindingsFixture, loadSpecSettingsFixture } from '../../test/fixtures.js';
import { createMemoryDeadLetterSink, DeadLetterSchema, findingId } from '../shared/index.js';
import {
  type ApiSpec,
  InvalidBindings,
  loadSpec,
  type Observation,
  type ObservationSignals,
  phase1SpecAnalysers,
  type ProbeObservation,
  type ResponseShape,
  type RuleFinding,
} from './index.js';
import { specAnalyserPrompt } from './prompts/shared.js';
import { runSpecAgent } from './run-spec-agent.js';
import type { SpecAnalyser, SpecModelStep } from './spec-analyser.js';
import type { SpecContext } from './spec-context.js';
import type { SpecSettings } from './spec-settings.js';
import { SpecReportSchema } from './spec-report.js';

const NOW = new Date('2026-11-09T10:00:00.000Z');
const clock = () => NOW;
const settings = await loadSpecSettingsFixture();

const load = async (name: string) => loadSpec(await loadApiFixture(name));

const aContext = async (after: string, overrides: Partial<SpecContext> = {}): Promise<SpecContext> => ({
  server: 'orders',
  before: await load('v1'),
  after: await load(after),
  observations: [],
  bindings: await loadBindingsFixture('v1'),
  tools: healthyTools.tools,
  ...overrides,
});

const aFinding = (overrides: Partial<RuleFinding> = {}): RuleFinding => ({
  id: 'f-1',
  analyser: 'removed-operations',
  category: 'compatibility',
  urgency: 'high',
  confidence: 0.9,
  target: { kind: 'operation', name: 'deleteOrder' },
  title: 'Operation `deleteOrder` was removed.',
  evidence: [{ source: 'spec', ref: '/paths/~1orders~1{orderId}/delete', detail: 'removed' }],
  suggestion: 'Remove the tool that calls it.',
  related: [],
  ...overrides,
});

const anAnalyser = (overrides: Partial<SpecAnalyser> = {}): SpecAnalyser => ({
  name: 'removed-operations',
  category: 'compatibility',
  appliesTo: () => true,
  analyse: () => Promise.resolve([aFinding()]),
  ...overrides,
});

const run = async (analysers: readonly SpecAnalyser[], after = 'v2-removed-endpoint', runSettings: SpecSettings = settings) =>
  runSpecAgent(await aContext(after), { settings: runSettings, analysers, clock, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() });

const TARGET = 'deleteOrder';

const aModelStep = (overrides: Partial<SpecModelStep> = {}): SpecModelStep => ({
  prompt: specAnalyserPrompt({
    analyser: 'removed-operations',
    version: 2,
    mode: 'confirm',
    role: 'You check removed operations.',
    task: 'Confirm each removal.',
    lookFor: ['a removal'],
    dontFlag: ['a move'],
    urgency: { high: 'a tool calls it' },
    targets: 'the removed operations',
    data: { removed: 'the removed operations' },
  }),
  input: (_ctx, delta) => ({ removed: JSON.stringify(delta.removed.map((o) => o.key)) }),
  targets: (_ctx, _delta, ruleFindings) => new Set(ruleFindings.map((f) => f.target.name)),
  ...overrides,
});

const aModelFinding = (overrides: Record<string, unknown> = {}) => ({
  target: TARGET,
  urgency: 'high',
  title: '`delete_order` calls an operation that is gone.',
  evidence: [{ source: 'spec', ref: '/paths/~1orders~1{orderId}/delete', detail: 'removed in 2.0.0' }],
  suggestion: 'Remove `delete_order`.',
  ...overrides,
});

const runWithModel = async (model: BaseChatModel, analyser: SpecAnalyser = anAnalyser({ modelStep: aModelStep() })) => {
  const deadLetters = createMemoryDeadLetterSink();
  const report = await runSpecAgent(await aContext('v2-removed-endpoint'), { settings, analysers: [analyser], clock, model, deadLetters });
  return { report, deadLetters: deadLetters.deadLetters };
};

const ORDER: ResponseShape = {
  type: 'object',
  properties: { customer: { type: 'string' }, orderId: { type: 'string' }, status: { type: 'string' }, totalCents: { type: 'integer' } },
};

const aProbe = (overrides: Partial<ProbeObservation> = {}): ProbeObservation => ({
  kind: 'probe',
  collector: 'sandbox-probe',
  collectedAt: '2026-10-25T12:00:00.000Z',
  operation: 'getOrder',
  status: 200,
  durationMs: 40,
  headers: { contentType: 'application/json' },
  shape: ORDER,
  ...overrides,
});

const runOnObservations = async (observations: readonly Observation[], analysers: readonly SpecAnalyser[]) =>
  runSpecAgent(await aContext('v1', { observations }), { settings, analysers, clock: () => FIXTURE_COLLECTED_AT, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() });

const signalsSpy = (seen: ObservationSignals[]): SpecAnalyser =>
  anAnalyser({
    analyse: (_ctx, _delta, signals) => {
      seen.push(signals);
      return Promise.resolve([]);
    },
  });

const disabling = (name: keyof SpecSettings['analysers']): SpecSettings => ({
  ...settings,
  analysers: { ...settings.analysers, [name]: { ...settings.analysers[name], enabled: false } },
});

describe('runSpecAgent', () => {
  it('runSpecAgent_v1AgainstItself_returnsNoFindingsAndCallsNoAnalyser', async () => {
    const calls: string[] = [];
    const analyser = anAnalyser({
      appliesTo: () => {
        calls.push('appliesTo');
        return true;
      },
      analyse: () => {
        calls.push('analyse');
        return Promise.resolve([aFinding()]);
      },
    });

    const report = await run([analyser], 'v1');

    expect(calls).toEqual([]);
    expect(report.findings).toEqual([]);
    expect(report.skipped).toEqual([]);
  });

  it('runSpecAgent_anyDelta_returnsAReportThatParses', async () => {
    const report = await run([anAnalyser()]);

    expect(SpecReportSchema.parse(report)).toEqual(report);
    expect(report).toMatchObject({
      server: 'orders',
      generatedAt: NOW.toISOString(),
      spec: { title: 'Orders API', before: '1.0.0', after: '2.0.0' },
      deadLetters: [],
    });
  });

  it('runSpecAgent_findings_getMethodRules', async () => {
    const report = await run([anAnalyser()]);

    expect(report.findings.map((f) => [f.id, f.method])).toEqual([['f-1', 'rules']]);
  });

  it('runSpecAgent_analyserThatDoesNotApply_isSkipped', async () => {
    const report = await run([anAnalyser({ appliesTo: () => false })]);

    expect(report.findings).toEqual([]);
    expect(report.skipped).toEqual([{ analyser: 'removed-operations', reason: 'does not apply' }]);
  });

  it('runSpecAgent_analyserDisabledInSpecYaml_isSkippedWithoutBeingCalled', async () => {
    const calls: string[] = [];
    const disabled = anAnalyser({
      appliesTo: () => {
        calls.push('appliesTo');
        return true;
      },
    });
    const working = anAnalyser({ name: 'auth-changes', analyse: () => Promise.resolve([aFinding({ id: 'f-2', analyser: 'auth-changes' })]) });

    const report = await run([disabled, working], 'v2-removed-endpoint', disabling('removed-operations'));

    expect(calls).toEqual([]);
    expect(report.findings.map((f) => f.id)).toEqual(['f-2']);
    expect(report.skipped).toEqual([{ analyser: 'removed-operations', reason: 'disabled in spec.yaml' }]);
  });

  it('runSpecAgent_throwingAnalyser_isSkippedAndOthersKeepTheirFindings', async () => {
    const throwing = anAnalyser({ analyse: () => Promise.reject(new Error('boom')) });
    const working = anAnalyser({ name: 'auth-changes', analyse: () => Promise.resolve([aFinding({ id: 'f-2', analyser: 'auth-changes' })]) });

    const report = await run([throwing, working]);

    expect(report.findings.map((f) => f.id)).toEqual(['f-2']);
    expect(report.skipped).toEqual([{ analyser: 'removed-operations', reason: expect.stringContaining('boom') }]);
  });

  it.each([
    ['invalid finding', { title: '' }, 'invalid finding'],
    ['wrong category', { category: 'coverage' }, 'category coverage'],
    ['wrong analyser name', { analyser: 'new-fields' }, 'finding from new-fields'],
  ] as const)('runSpecAgent_%s_isSkippedAndOthersKeepTheirFindings', async (_name, overrides, reason) => {
    const bad = anAnalyser({ analyse: () => Promise.resolve([aFinding(overrides as Partial<RuleFinding>)]) });
    const working = anAnalyser({ name: 'auth-changes', analyse: () => Promise.resolve([aFinding({ id: 'f-2', analyser: 'auth-changes' })]) });

    const report = await run([bad, working]);

    expect(report.findings.map((f) => f.id)).toEqual(['f-2']);
    expect(report.skipped).toEqual([{ analyser: 'removed-operations', reason: expect.stringContaining(reason) }]);
  });

  it('runSpecAgent_twoAnalysersFindingTheSameId_mergesThem', async () => {
    const first = anAnalyser({ analyse: () => Promise.resolve([aFinding({ urgency: 'low', confidence: 0.5 })]) });
    const second = anAnalyser({
      name: 'auth-changes',
      analyse: () => Promise.resolve([aFinding({ analyser: 'auth-changes', urgency: 'critical', evidence: [{ source: 'spec', ref: 'r', detail: 'd' }] })]),
    });

    const report = await run([first, second]);

    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({ urgency: 'critical', confidence: 0.9 });
    expect(report.findings[0]?.evidence).toHaveLength(2);
  });

  it('runSpecAgent_analyserReceivesTheDeltaAndTheClock', async () => {
    let seen: { removed: readonly string[]; clock: Date } | undefined;
    const analyser = anAnalyser({
      analyse: (_ctx, delta, _signals, deps) => {
        seen = { removed: delta.removed.map((o) => o.key), clock: deps.clock() };
        return Promise.resolve([]);
      },
    });

    await run([analyser]);

    expect(seen).toEqual({ removed: ['DELETE /orders/{}'], clock: NOW });
  });

  it('runSpecAgent_bindingNamingAnUnknownOperation_rejectsWithInvalidBindings', async () => {
    const ctx = await aContext('v2-removed-endpoint', { bindings: { bindings: [{ tool: 'get_order', operations: ['noSuchOperation'] }] } });

    await expect(runSpecAgent(ctx, { settings, analysers: [anAnalyser()], clock, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() })).rejects.toBeInstanceOf(InvalidBindings);
  });

  it('runSpecAgent_input_isNotMutated', async () => {
    const ctx = await aContext('v2-removed-endpoint');
    const before: ApiSpec = structuredClone(ctx.before);

    await runSpecAgent(ctx, { settings, analysers: [anAnalyser()], clock, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() });

    expect(ctx.before).toEqual(before);
  });

  it('runSpecAgent_v1WithHealthyObservations_givesZeroFindings', async () => {
    const report = await runOnObservations(await collectFixtureObservations('v1', { gateway: 'healthy' }), phase1SpecAnalysers(settings));

    expect(report.findings).toEqual([]);
    expect(report.skipped).toEqual([]);
  });

  it('runSpecAgent_unchangedSpecWithAgreeingSignals_runsNoAnalyser', async () => {
    const seen: ObservationSignals[] = [];

    await runOnObservations([aProbe()], [signalsSpy(seen)]);

    expect(seen).toEqual([]);
  });

  it('runSpecAgent_unchangedSpecWithADisagreeingSignal_runsTheAnalysersWithTheSignals', async () => {
    const seen: ObservationSignals[] = [];

    await runOnObservations([aProbe({ status: 500, shape: undefined })], [signalsSpy(seen)]);

    expect(seen).toHaveLength(1);
    expect(seen[0]?.probes).toMatchObject([{ operation: 'getOrder', status: 500, documentedStatus: false }]);
  });
});

describe('runSpecAgent model step', () => {
  it('runSpecAgent_validModelOutput_addsAModelFindingBesideTheRuleFinding', async () => {
    const { report, deadLetters } = await runWithModel(createFakeModel({ 'removed-operations': { findings: [aModelFinding()] } }));

    expect(deadLetters).toEqual([]);
    expect(report.deadLetters).toEqual([]);
    expect(report.findings.map((f) => [f.method, f.confidence])).toEqual([
      ['rules', 0.9],
      ['model', settings.model.findingConfidence],
    ]);
    expect(report.findings[1]).toMatchObject({
      id: findingId('removed-operations', { kind: 'operation', name: TARGET }, 'model'),
      analyser: 'removed-operations',
      category: 'compatibility',
      urgency: 'high',
      target: { kind: 'operation', name: TARGET },
      related: ['f-1'],
    });
  });

  it('runSpecAgent_modelStep_receivesTheDataAndTheRuleFindings', async () => {
    const model = createFakeModel();

    await runWithModel(model);

    const human = model.callsFor('removed-operations')[0]?.messages.at(-1)?.text ?? '';
    expect(human).toContain('<data name="removed">\n["DELETE /orders/{}"]\n</data>');
    expect(human).toContain('"title":"Operation `deleteOrder` was removed."');
  });

  it('runSpecAgent_noTargets_makesNoModelCall', async () => {
    const { report, deadLetters } = await runWithModel(unusedModel(), anAnalyser({ modelStep: aModelStep({ targets: () => new Set() }) }));

    expect(report.findings.map((f) => f.method)).toEqual(['rules']);
    expect(deadLetters).toEqual([]);
  });

  it('runSpecAgent_malformedOutputAfterRepair_deadLettersTheStepAndKeepsTheRuleFinding', async () => {
    const model = createFakeModel({ 'removed-operations': { findings: [aModelFinding({ urgency: 'urgent' })] } });

    const { report, deadLetters } = await runWithModel(model);

    expect(model.callsFor('removed-operations')).toHaveLength(2);
    expect(report.findings.map((f) => f.method)).toEqual(['rules']);
    expect(deadLetters).toEqual([
      {
        id: expect.stringMatching(/^[0-9a-f]{16}$/),
        analyser: 'removed-operations',
        method: 'model',
        server: 'orders',
        spec: { before: '1.0.0', after: '2.0.0' },
        generatedAt: NOW.toISOString(),
        reason: expect.stringContaining('invalid output'),
        attempts: 2,
        promptVersion: 2,
        output: expect.stringContaining('urgent'),
      },
    ]);
    expect(DeadLetterSchema.parse(deadLetters[0])).toEqual(deadLetters[0]);
    expect(report.deadLetters).toEqual([{ analyser: 'removed-operations', method: 'model', id: deadLetters[0]?.id, reason: deadLetters[0]?.reason }]);
  });

  it('runSpecAgent_repairedOutput_keepsTheRepairedFinding', async () => {
    const model = createFakeModel({ 'removed-operations': inTurn({ findings: [aModelFinding({ urgency: 'urgent' })] }, { findings: [aModelFinding()] }) });

    const { report, deadLetters } = await runWithModel(model);

    expect(deadLetters).toEqual([]);
    expect(report.findings.map((f) => f.method)).toEqual(['rules', 'model']);
  });

  it('runSpecAgent_targetOutsideTheAllowedTargets_isRejectedAsInvalidOutput', async () => {
    const { report, deadLetters } = await runWithModel(createFakeModel({ 'removed-operations': { findings: [aModelFinding({ target: 'getOrder' })] } }));

    expect(report.findings.map((f) => f.method)).toEqual(['rules']);
    expect(deadLetters[0]?.reason).toContain('target getOrder');
  });

  it('runSpecAgent_targetInNeitherSpec_isRejectedEvenWhenTheStepAllowsIt', async () => {
    const analyser = anAnalyser({ modelStep: aModelStep({ targets: () => new Set([TARGET, 'noSuchOperation']) }) });

    const { report, deadLetters } = await runWithModel(createFakeModel({ 'removed-operations': { findings: [aModelFinding({ target: 'noSuchOperation' })] } }), analyser);

    expect(report.findings.map((f) => f.method)).toEqual(['rules']);
    expect(deadLetters[0]?.reason).toContain('target noSuchOperation');
  });

  it('runSpecAgent_modelCallThrows_deadLettersTheStepWithNoOutput', async () => {
    const { report, deadLetters } = await runWithModel(createFakeModel({ 'removed-operations': new Error('429 rate limited') }));

    expect(report.findings.map((f) => f.method)).toEqual(['rules']);
    expect(deadLetters).toEqual([expect.objectContaining({ method: 'model', reason: expect.stringContaining('429') })]);
    expect(deadLetters[0]).not.toHaveProperty('output');
  });

  it('runSpecAgent_secretInModelOutput_isRedactedInTheDeadLetter', async () => {
    const fakeKey = 'sk-or-fake-0000000000000000';

    const { deadLetters } = await runWithModel(createFakeModel({ 'removed-operations': { findings: [aModelFinding({ urgency: 'urgent', title: `uses ${fakeKey}` })] } }));

    expect(deadLetters[0]).toHaveProperty('output');
    expect(JSON.stringify(deadLetters[0])).not.toContain(fakeKey);
  });

  it('runSpecAgent_rulesThatThrow_makeNoModelCall', async () => {
    const { report } = await runWithModel(unusedModel(), anAnalyser({ analyse: () => Promise.reject(new Error('boom')), modelStep: aModelStep() }));

    expect(report.skipped).toEqual([{ analyser: 'removed-operations', reason: expect.stringContaining('boom') }]);
    expect(report.deadLetters).toEqual([]);
  });
});
