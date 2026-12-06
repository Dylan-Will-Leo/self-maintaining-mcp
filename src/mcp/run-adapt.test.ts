import { describe, expect, it, vi } from 'vitest';
import { unusedModel } from '../../test/fake-model.js';
import { loadAdaptContextFixture, loadAdaptSettingsFixture } from '../../test/fixtures.js';
import {
  type AdaptContext,
  AdaptReportSchema,
  createMemoryDeadLetterSink,
  type Analyser,
  type AnalyserName,
  findingId,
  InvalidAdaptInput,
  type RuleFinding,
  runAdapt,
  type Signals,
  type UsageEvent,
} from './index.js';

const settings = await loadAdaptSettingsFixture();

const NOW = new Date('2026-10-01T00:00:00.000Z');
const clock = () => NOW;

const healthyContext = () => loadAdaptContextFixture({ mcp: 'healthy', config: 'healthy', logs: 'healthy' });

type FindingOverrides = Partial<Omit<RuleFinding, 'target'>> & { readonly target?: RuleFinding['target'] };

const aFinding = (overrides: FindingOverrides = {}): RuleFinding => {
  const analyser = overrides.analyser ?? 'unused-tools';
  const target = overrides.target ?? { kind: 'tool', name: 'delete_order' };
  return {
    id: findingId(analyser, target),
    analyser,
    category: 'optimisation',
    urgency: 'low',
    confidence: 0.9,
    target,
    title: 'delete_order is never called',
    evidence: [{ source: 'logs', ref: 'delete_order', detail: '0 calls in 30 days' }],
    suggestion: 'Remove the tool.',
    related: [],
    ...overrides,
  };
};

const anAnalyser = (overrides: Partial<Analyser> = {}): Analyser => ({
  name: 'unused-tools',
  category: 'optimisation',
  appliesTo: () => true,
  analyse: () => Promise.resolve([]),
  ...overrides,
});

const analyserWithFindings = (name: AnalyserName, ...findings: RuleFinding[]): Analyser =>
  anAnalyser({
    name,
    category: findings[0]?.category === 'security' ? 'security' : 'optimisation',
    analyse: () => Promise.resolve(findings),
  });

const anEvent = (ts: string): UsageEvent => ({
  ts,
  userId: 'alice',
  sessionId: 'session-1',
  tool: 'get_order',
  argsHash: 'a'.repeat(64),
  durationMs: 10,
  outcome: 'ok',
  outputBytes: 100,
});

describe('findingId', () => {
  it('findingId_sameAnalyserAndTarget_isStable16HexChars', () => {
    const id = findingId('unused-tools', { kind: 'tool', name: 'delete_order' });

    expect(id).toMatch(/^[0-9a-f]{16}$/);
    expect(findingId('unused-tools', { kind: 'tool', name: 'delete_order' })).toBe(id);
  });

  it.each([
    ['Analyser', findingId('rug-pull', { kind: 'tool', name: 'delete_order' })],
    ['Kind', findingId('unused-tools', { kind: 'grant', name: 'delete_order' })],
    ['Name', findingId('unused-tools', { kind: 'tool', name: 'get_order' })],
    ['Method', findingId('unused-tools', { kind: 'tool', name: 'delete_order' }, 'model')],
  ])('findingId_different%s_changesId', (_, other) => {
    expect(other).not.toBe(findingId('unused-tools', { kind: 'tool', name: 'delete_order' }));
  });
});

describe('runAdapt', () => {
  it('runAdapt_noAnalysers_returnsEmptyValidReport', async () => {
    const report = await runAdapt(await healthyContext(), { settings, analysers: [], clock, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() });

    expect(report).toEqual({
      server: 'orders',
      generatedAt: '2026-10-01T00:00:00.000Z',
      window: { from: '2026-09-01T00:00:00Z', to: '2026-09-30T23:59:59Z' },
      findings: [],
      skipped: [],
      deadLetters: [],
      overrides: [],
      cost: { totalUsd: 0, inputTokens: 0, outputTokens: 0, calls: 0, byAnalyser: {} },
    });
    expect(AdaptReportSchema.parse(report)).toEqual(report);
  });

  it.each([
    ['FromAfterTo', { from: '2026-09-30T00:00:00Z', to: '2026-09-01T00:00:00Z' }],
    ['FromEqualToTo', { from: '2026-09-01T00:00:00Z', to: '2026-09-01T00:00:00Z' }],
  ])('runAdapt_windowWith%s_throwsInvalidAdaptInput', async (_, window) => {
    const ctx = { ...(await healthyContext()), window };

    await expect(runAdapt(ctx, { settings, analysers: [], clock, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() })).rejects.toThrow(InvalidAdaptInput);
  });

  it('runAdapt_eventsOutsideWindow_areDroppedBeforeSignals', async () => {
    const seen: { events: readonly UsageEvent[]; signals: Signals }[] = [];
    const ctx: AdaptContext = {
      ...(await healthyContext()),
      events: [anEvent('2026-08-31T23:59:59Z'), anEvent('2026-09-01T00:00:00Z'), anEvent('2026-09-30T23:59:59Z'), anEvent('2026-10-01T00:00:00Z')],
    };
    const analyser = anAnalyser({
      analyse: (actx, signals) => {
        seen.push({ events: actx.events, signals });
        return Promise.resolve([]);
      },
    });

    await runAdapt(ctx, { settings, analysers: [analyser], clock, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() });

    expect(seen[0]?.events.map((e) => e.ts)).toEqual(['2026-09-01T00:00:00Z', '2026-09-30T23:59:59Z']);
    expect(seen[0]?.signals.tools.get('get_order')?.calls).toBe(2);
  });

  it('runAdapt_analyserDoesNotApply_isSkippedWithoutRunning', async () => {
    const analyse = vi.fn(() => Promise.resolve([aFinding()]));
    const analyser = anAnalyser({ appliesTo: () => false, analyse });

    const report = await runAdapt(await healthyContext(), { settings, analysers: [analyser], clock, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() });

    expect(analyse).not.toHaveBeenCalled();
    expect(report.findings).toEqual([]);
    expect(report.skipped).toEqual([{ analyser: 'unused-tools', reason: 'does not apply' }]);
    expect(report.deadLetters).toEqual([]);
  });

  it('runAdapt_settingsWithOverrides_listsThemInTheReport', async () => {
    const overrides = [{ key: 'analysers.overused-tools.minCalls', defaultValue: '50', value: '10' }];

    const report = await runAdapt(await healthyContext(), { settings: { ...settings, overrides }, analysers: [], clock, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() });

    expect(report.overrides).toEqual(overrides);
    expect(AdaptReportSchema.parse(report)).toEqual(report);
  });

  it('runAdapt_analyserDisabled_isSkippedWithoutRunning', async () => {
    const appliesTo = vi.fn(() => true);
    const analyse = vi.fn(() => Promise.resolve([aFinding()]));
    const disabled = { ...settings, analysers: { ...settings.analysers, 'unused-tools': { ...settings.analysers['unused-tools'], enabled: false } } };

    const report = await runAdapt(await healthyContext(), {
      settings: disabled,
      analysers: [anAnalyser({ appliesTo, analyse })],
      clock,
      model: unusedModel(),
      deadLetters: createMemoryDeadLetterSink(),
    });

    expect(appliesTo).not.toHaveBeenCalled();
    expect(analyse).not.toHaveBeenCalled();
    expect(report.findings).toEqual([]);
    expect(report.skipped).toEqual([{ analyser: 'unused-tools', reason: 'disabled in adapt.yaml' }]);
    expect(report.deadLetters).toEqual([]);
  });

  it('runAdapt_appliesToThrows_deadLettersAsRules', async () => {
    const analyser = anAnalyser({ appliesTo: () => { throw new Error('no tools'); } });

    const report = await runAdapt(await healthyContext(), { settings, analysers: [analyser], clock, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() });

    expect(report.skipped).toEqual([]);
    expect(report.deadLetters).toEqual([{ analyser: 'unused-tools', method: 'rules', id: expect.any(String), reason: 'no tools' }]);
  });

  it('runAdapt_withSource_passesSourceToSecurityAnalysersOnly', async () => {
    const received = new Map<string, boolean>();
    const analyserRecordingSource = (name: AnalyserName, category: Analyser['category']): Analyser =>
      anAnalyser({
        name,
        category,
        analyse: (ctx) => {
          received.set(name, ctx.source !== undefined);
          return Promise.resolve([]);
        },
      });
    const ctx = await loadAdaptContextFixture({ mcp: 'healthy', config: 'healthy', logs: 'healthy', withSource: true });

    await runAdapt(ctx, { settings, analysers: [analyserRecordingSource('unused-tools', 'optimisation'), analyserRecordingSource('rug-pull', 'security')], clock, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() });

    expect(Object.fromEntries(received)).toEqual({ 'unused-tools': false, 'rug-pull': true });
  });

  it('runAdapt_analyser_receivesClockAndModel', async () => {
    const analyse = vi.fn(() => Promise.resolve([]));

    const model = unusedModel();

    await runAdapt(await healthyContext(), { settings, analysers: [anAnalyser({ analyse })], clock, model, deadLetters: createMemoryDeadLetterSink() });

    expect(analyse).toHaveBeenCalledWith(expect.anything(), expect.anything(), { clock, model });
  });

  it.each([
    ['Rejects', anAnalyser({ name: 'rug-pull', category: 'security', analyse: () => Promise.reject(new Error('boom')) }), 'boom'],
    ['ReturnsInvalidFinding', analyserWithFindings('rug-pull', aFinding({ analyser: 'rug-pull', category: 'security', confidence: 2 })), /^invalid finding/],
    ['ReturnsFindingUnderAnotherName', analyserWithFindings('rug-pull', aFinding({ analyser: 'unused-tools', category: 'security' })), /^finding from unused-tools/],
    ['ReturnsFindingWithAnotherCategory', anAnalyser({ name: 'rug-pull', category: 'security', analyse: () => Promise.resolve([aFinding({ analyser: 'rug-pull', category: 'optimisation' })]) }), /^finding with category optimisation/],
  ])('runAdapt_analyserThat%s_deadLettersAsRulesAndOthersKept', async (_, bad, reason) => {
    const good = analyserWithFindings('unused-tools', aFinding());
    const kept = analyserWithFindings('tool-performance', aFinding({ analyser: 'tool-performance', target: { kind: 'tool', name: 'list_orders' } }));

    const report = await runAdapt(await healthyContext(), { settings, analysers: [good, bad, kept], clock, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() });

    expect(report.findings.map((f) => f.analyser).sort()).toEqual(['tool-performance', 'unused-tools']);
    expect(report.deadLetters).toEqual([{ analyser: 'rug-pull', method: 'rules', id: expect.any(String), reason: expect.stringMatching(reason) }]);
    expect(report.skipped).toEqual([]);
  });

  it('runAdapt_oneBadFinding_dropsAllFindingsOfThatAnalyser', async () => {
    const analyser = analyserWithFindings(
      'unused-tools',
      aFinding(),
      aFinding({ target: { kind: 'tool', name: 'get_order' }, title: '' }),
    );

    const report = await runAdapt(await healthyContext(), { settings, analysers: [analyser], clock, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() });

    expect(report.findings).toEqual([]);
    expect(report.deadLetters).toEqual([{ analyser: 'unused-tools', method: 'rules', id: expect.any(String), reason: expect.stringMatching(/^invalid finding/) }]);
  });

  it('runAdapt_findingsWithSameId_areMerged', async () => {
    const analyser = analyserWithFindings(
      'unused-tools',
      aFinding({ urgency: 'low', confidence: 0.9 }),
      aFinding({
        urgency: 'medium',
        confidence: 0.6,
        evidence: [
          { source: 'logs', ref: 'delete_order', detail: '0 calls in 30 days' },
          { source: 'tools', ref: 'delete_order', detail: 'destructive' },
        ],
      }),
    );

    const report = await runAdapt(await healthyContext(), { settings, analysers: [analyser], clock, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() });

    expect(report.findings).toEqual([
      {
        ...aFinding({
          urgency: 'medium',
          confidence: 0.9,
          evidence: [
            { source: 'logs', ref: 'delete_order', detail: '0 calls in 30 days' },
            { source: 'tools', ref: 'delete_order', detail: 'destructive' },
          ],
        }),
        method: 'rules',
      },
    ]);
  });

  it('runAdapt_findingsOnSameTarget_areRelated', async () => {
    const unused = aFinding();
    const rugPull = aFinding({ analyser: 'rug-pull', category: 'security', urgency: 'critical' });
    const otherTool = aFinding({ analyser: 'tool-performance', target: { kind: 'tool', name: 'list_orders' } });
    const sameNameOtherKind = aFinding({ analyser: 'unused-permissions', category: 'security', target: { kind: 'grant', name: 'delete_order' } });

    const report = await runAdapt(await healthyContext(), {
      settings, analysers: [
        analyserWithFindings('unused-tools', unused),
        analyserWithFindings('rug-pull', rugPull),
        analyserWithFindings('tool-performance', otherTool),
        analyserWithFindings('unused-permissions', sameNameOtherKind),
      ],
      clock,
      model: unusedModel(),
      deadLetters: createMemoryDeadLetterSink(),
    });

    const relatedById = Object.fromEntries(report.findings.map((f) => [f.id, f.related]));
    expect(relatedById).toEqual({
      [unused.id]: [rugPull.id],
      [rugPull.id]: [unused.id],
      [otherTool.id]: [],
      [sameNameOtherKind.id]: [],
    });
  });

  it('runAdapt_findings_areSortedByUrgencyThenConfidenceThenId', async () => {
    const findings = [
      aFinding({ target: { kind: 'tool', name: 'a' }, urgency: 'low', confidence: 1 }),
      aFinding({ target: { kind: 'tool', name: 'b' }, urgency: 'high', confidence: 0.5 }),
      aFinding({ target: { kind: 'tool', name: 'c' }, urgency: 'high', confidence: 0.9 }),
      aFinding({ target: { kind: 'tool', name: 'd' }, urgency: 'critical', confidence: 0.1 }),
      aFinding({ target: { kind: 'tool', name: 'e' }, urgency: 'medium', confidence: 0.7 }),
      aFinding({ target: { kind: 'tool', name: 'f' }, urgency: 'medium', confidence: 0.7 }),
    ];
    const [e, f] = [findings[4]?.id ?? '', findings[5]?.id ?? ''].sort();

    const report = await runAdapt(await healthyContext(), { settings, analysers: [analyserWithFindings('unused-tools', ...findings)], clock, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() });

    expect(report.findings.map((x) => x.id)).toEqual([
      findings[3]?.id,
      findings[2]?.id,
      findings[1]?.id,
      e,
      f,
      findings[0]?.id,
    ]);
  });

  it('runAdapt_withFindingsNotApplicableAndFailed_returnsReportMatchingSchema', async () => {
    const report = await runAdapt(await healthyContext(), {
      settings, analysers: [
        analyserWithFindings('unused-tools', aFinding()),
        anAnalyser({ name: 'rug-pull', appliesTo: () => false }),
        anAnalyser({ name: 'tool-performance', analyse: () => Promise.reject(new Error('boom')) }),
      ],
      clock,
      model: unusedModel(),
      deadLetters: createMemoryDeadLetterSink(),
    });

    expect(AdaptReportSchema.parse(report)).toEqual(report);
  });
});
