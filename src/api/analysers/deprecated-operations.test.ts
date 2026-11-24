import { describe, expect, it } from 'vitest';
import { unusedModel } from '../../../test/fake-model.js';
import { createMemoryDeadLetterSink } from '../../shared/index.js';
import healthyTools from '../../../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import { loadApiFixture, loadBindingsFixture, loadSpecSettingsFixture } from '../../../test/fixtures.js';
import { type ApiSpec, loadSpec, runSpecAgent, type SpecContext } from '../index.js';
import { createDeprecatedOperationsAnalyser } from './deprecated-operations.js';

const settings = await loadSpecSettingsFixture();

const load = async (name: string) => loadSpec(await loadApiFixture(name));
const deprecatedWithSunset = async (sunsetLine: string) =>
  loadSpec((await loadApiFixture('v2-deprecated-endpoint')).replace('      x-sunset: 2026-11-15\n', sunsetLine));

type Options = { readonly now?: string; readonly sunsetWithinDays?: number; readonly bindings?: SpecContext['bindings'] };

const reportFor = async (after: ApiSpec | string, options: Options = {}) => {
  const ctx: SpecContext = {
    server: 'orders',
    before: await load('v1'),
    after: typeof after === 'string' ? await load(after) : after,
    observations: [],
    bindings: options.bindings ?? (await loadBindingsFixture('v1')),
    tools: healthyTools.tools,
  };
  const section = settings.analysers['deprecated-operations'];
  const analyser = createDeprecatedOperationsAnalyser({ ...section, sunsetWithinDays: options.sunsetWithinDays ?? section.sunsetWithinDays });
  return runSpecAgent(ctx, { settings, analysers: [analyser], clock: () => new Date(options.now ?? '2026-10-26T10:00:00.000Z'), model: unusedModel(), deadLetters: createMemoryDeadLetterSink() });
};

const SUNSET_REF = '/paths/~1orders/get/x-sunset';

describe('deprecatedOperationsAnalyser', () => {
  it('analyse_boundOperationWithSunsetWithin30Days_reportsHighNamingToolAndDate', async () => {
    const report = await reportFor('v2-deprecated-endpoint');

    expect(report.skipped).toEqual([]);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      analyser: 'deprecated-operations',
      category: 'compatibility',
      urgency: 'high',
      confidence: 1,
      method: 'rules',
      target: { kind: 'operation', name: 'listOrders' },
      title: 'Operation `listOrders` is deprecated, with a sunset on 2026-11-15. `list_orders` calls it.',
      evidence: [
        { source: 'spec', ref: '/paths/~1orders/get/deprecated', detail: 'now deprecated' },
        { source: 'spec', ref: SUNSET_REF, detail: 'sunset 2026-11-15' },
        { source: 'config', ref: 'api-bindings.yaml', detail: '`list_orders` calls `listOrders`' },
      ],
      suggestion: 'Move `list_orders` to a replacement before 2026-11-15.',
    });
  });

  it('analyse_boundOperationWithSunsetLater_reportsMedium', async () => {
    const report = await reportFor('v2-deprecated-endpoint', { now: '2026-10-01T10:00:00.000Z' });

    expect(report.findings.map((f) => f.urgency)).toEqual(['medium']);
  });

  it('analyse_sunsetWithinDaysOption_setsTheCutOff', async () => {
    const report = await reportFor('v2-deprecated-endpoint', { now: '2026-10-01T10:00:00.000Z', sunsetWithinDays: 60 });

    expect(report.findings.map((f) => f.urgency)).toEqual(['high']);
  });

  it('analyse_sunsetAlreadyPast_reportsHighAndSaysSo', async () => {
    const report = await reportFor('v2-deprecated-endpoint', { now: '2026-11-20T10:00:00.000Z' });

    expect(report.findings[0]).toMatchObject({
      urgency: 'high',
      title: 'Operation `listOrders` passed its sunset on 2026-11-15. `list_orders` still calls it.',
      suggestion: 'Move `list_orders` to a replacement now: the operation can be removed at any time.',
    });
  });

  it.each([
    ['missing', ''],
    ['unparseable', '      x-sunset: next spring\n'],
    ['an impossible date', '      x-sunset: 2026-02-30\n'],
  ])('analyse_sunset%s_reportsMediumWithNoSunsetDate', async (_case, sunsetLine) => {
    const report = await reportFor(await deprecatedWithSunset(sunsetLine));

    expect(report.findings[0]).toMatchObject({
      urgency: 'medium',
      title: 'Operation `listOrders` is deprecated, with no sunset date. `list_orders` calls it.',
      evidence: [{ source: 'spec' }, { source: 'spec', ref: SUNSET_REF, detail: 'no sunset date' }, { source: 'config' }],
      suggestion: 'Plan to move `list_orders` to a replacement.',
    });
  });

  it('analyse_unboundOperation_reportsLow', async () => {
    const bindings = { bindings: (await loadBindingsFixture('v1')).bindings.filter((b) => b.tool !== 'list_orders') };

    const report = await reportFor('v2-deprecated-endpoint', { bindings });

    expect(report.findings[0]).toMatchObject({
      urgency: 'low',
      title: 'Operation `listOrders` is deprecated, with a sunset on 2026-11-15. No tool calls it.',
      suggestion: 'Nothing to change: no tool calls it.',
    });
    expect(report.findings[0]?.evidence.map((e) => e.source)).toEqual(['spec', 'spec']);
  });

  it.each([
    'v1',
    'v2-added-endpoint',
    'v2-auth-changed',
    'v2-changed-type',
    'v2-enum-changes',
    'v2-new-field',
    'v2-removed-endpoint',
    'v2-removed-response-field',
    'v2-renamed-operation',
    'v2-required-field',
    'v2-unbound-change',
  ])('analyse_%s_reportsNothing', async (fixture) => {
    const report = await reportFor(fixture);

    expect(report.skipped).toEqual([]);
    expect(report.findings).toEqual([]);
  });
});
