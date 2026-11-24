import { describe, expect, it } from 'vitest';
import healthyTools from '../../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import { loadApiFixture, loadBindingsFixture, loadSpecSettingsFixture } from '../../test/fixtures.js';
import { type ApiSpec, InvalidBindings, loadSpec, type RuleFinding } from './index.js';
import { runSpecAgent } from './run-spec-agent.js';
import type { SpecAnalyser } from './spec-analyser.js';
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
  runSpecAgent(await aContext(after), { settings: runSettings, analysers, clock });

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
      analyse: (_ctx, delta, deps) => {
        seen = { removed: delta.removed.map((o) => o.key), clock: deps.clock() };
        return Promise.resolve([]);
      },
    });

    await run([analyser]);

    expect(seen).toEqual({ removed: ['DELETE /orders/{}'], clock: NOW });
  });

  it('runSpecAgent_bindingNamingAnUnknownOperation_rejectsWithInvalidBindings', async () => {
    const ctx = await aContext('v2-removed-endpoint', { bindings: { bindings: [{ tool: 'get_order', operations: ['noSuchOperation'] }] } });

    await expect(runSpecAgent(ctx, { settings, analysers: [anAnalyser()], clock })).rejects.toBeInstanceOf(InvalidBindings);
  });

  it('runSpecAgent_input_isNotMutated', async () => {
    const ctx = await aContext('v2-removed-endpoint');
    const before: ApiSpec = structuredClone(ctx.before);

    await runSpecAgent(ctx, { settings, analysers: [anAnalyser()], clock });

    expect(ctx.before).toEqual(before);
  });
});
