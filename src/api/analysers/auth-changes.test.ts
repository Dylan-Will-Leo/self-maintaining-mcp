import { describe, expect, it } from 'vitest';
import { unusedModel } from '../../../test/fake-model.js';
import { createMemoryDeadLetterSink } from '../../shared/index.js';
import healthyTools from '../../../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import { loadApiFixture, loadBindingsFixture, loadSpecSettingsFixture } from '../../../test/fixtures.js';
import { type ApiSpec, loadSpec, runSpecAgent, type SpecContext } from '../index.js';
import { createAuthChangesAnalyser } from './auth-changes.js';

const settings = await loadSpecSettingsFixture();

const NOW = new Date('2026-11-09T10:00:00.000Z');
const SANDBOX = 'https://sandbox.orders.example.test/v1';
const load = async (name: string) => loadSpec(await loadApiFixture(name));

const reportFor = async (after: string | ApiSpec, bindings?: SpecContext['bindings']) => {
  const ctx: SpecContext = {
    server: 'orders',
    before: await load('v1'),
    after: typeof after === 'string' ? await load(after) : after,
    observations: [],
    bindings: bindings ?? (await loadBindingsFixture('v1')),
    tools: healthyTools.tools,
  };
  return runSpecAgent(ctx, { settings, analysers: [createAuthChangesAnalyser(settings.analysers['auth-changes'])], clock: () => NOW, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() });
};

describe('authChangesAnalyser', () => {
  it('analyse_operationMovedToOAuth_reportsOneCriticalFindingNamingBoundTools', async () => {
    const report = await reportFor('v2-auth-changed');

    expect(report.skipped).toEqual([]);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      analyser: 'auth-changes',
      category: 'compatibility',
      urgency: 'critical',
      confidence: 1,
      method: 'rules',
      target: { kind: 'operation', name: 'getOrder' },
      evidence: [
        { source: 'spec', ref: '/paths/~1orders~1{orderId}/get/security', detail: '[{"apiKey":[]}] → [{"oauth":["orders:read"]}]' },
        { source: 'config', ref: 'api-bindings.yaml', detail: '`create_refund` calls `getOrder`' },
        { source: 'config', ref: 'api-bindings.yaml', detail: '`get_order` calls `getOrder`' },
      ],
    });
    expect(report.findings[0]?.title).toContain('`create_refund`, `get_order`');
    expect(report.findings[0]?.suggestion).toMatch(/authenticate/i);
  });

  it('analyse_operationMovedToOAuthWithNoBoundTool_reportsMediumUrgency', async () => {
    const bindings = {
      bindings: (await loadBindingsFixture('v1')).bindings.filter((b) => !b.operations.includes('getOrder')),
    };

    const report = await reportFor('v2-auth-changed', bindings);

    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({ urgency: 'medium', target: { kind: 'operation', name: 'getOrder' } });
    expect(report.findings[0]?.evidence.map((e) => e.source)).toEqual(['spec']);
    expect(report.findings[0]?.suggestion).toMatch(/nothing to change/i);
  });

  it('analyse_securitySchemeRedefined_reportsTheSchemeChange', async () => {
    const text = (await loadApiFixture('v1')).replace('name: X-Api-Key', 'name: X-Key');

    const report = await reportFor(await loadSpec(text));

    expect(report.findings.length).toBeGreaterThan(0);
    for (const finding of report.findings) {
      expect(finding.evidence[0]).toMatchObject({ source: 'spec', ref: '/components/securitySchemes/apiKey' });
    }
  });

  it('analyse_sandboxServerRemoved_reportsOneServerFinding', async () => {
    const text = (await loadApiFixture('v1')).replace(/ {2}- url: https:\/\/sandbox.*\n/, '');

    const report = await reportFor(await loadSpec(text));

    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({
      analyser: 'auth-changes',
      urgency: 'critical',
      confidence: 0.7,
      target: { kind: 'server', name: SANDBOX },
      evidence: [{ source: 'spec', ref: '/servers/1/url', detail: 'removed' }],
    });
    expect(report.findings[0]?.title).toContain(`\`${SANDBOX}\``);
  });

  it('analyse_serverAdded_reportsNothing', async () => {
    const text = (await loadApiFixture('v1')).replace(/(servers:\n)/, '$1  - url: https://eu.orders.example.test/v1\n');

    expect((await reportFor(await loadSpec(text))).findings).toEqual([]);
  });

  it('analyse_v1AgainstItself_reportsNothing', async () => {
    expect((await reportFor('v1')).findings).toEqual([]);
  });

  it.each([
    'v2-added-endpoint',
    'v2-changed-type',
    'v2-deprecated-endpoint',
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
