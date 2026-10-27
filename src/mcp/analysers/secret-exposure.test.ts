import { describe, expect, it } from 'vitest';
import { unusedModel } from '../../../test/fake-model.js';
import { loadAdaptContextFixture, loadAdaptSettingsFixture } from '../../../test/fixtures.js';
import { type AdaptContext, computeSignals, createMemoryDeadLetterSink, findingId, runAdapt } from '../index.js';
import { createSecretExposureAnalyser } from './secret-exposure.js';

const settings = await loadAdaptSettingsFixture();

const clock = () => new Date('2026-10-01T00:00:00.000Z');

const contextWithSource = (mcp: string) => loadAdaptContextFixture({ mcp, config: 'healthy', logs: 'healthy', withSource: true });

const analyse = (ctx: AdaptContext) => createSecretExposureAnalyser(settings.analysers['secret-exposure']).analyse(ctx, computeSignals(ctx.events), { clock, model: unusedModel() });

const withLines = async (...lines: string[]): Promise<AdaptContext> => ({
  ...(await contextWithSource('healthy')),
  source: [{ path: 'src/server.ts', content: lines.join('\n') }],
});

const LEAKED_PATH = 'fixtures/mcp/leaked-secret/server.ts';

describe('secret-exposure', () => {
  it('analyse_leakedSecret_flagsTheLineWithoutTheValue', async () => {
    const target = { kind: 'server', name: LEAKED_PATH } as const;

    expect(await analyse(await contextWithSource('leaked-secret'))).toEqual([
      {
        id: findingId('secret-exposure', target),
        analyser: 'secret-exposure',
        category: 'security',
        urgency: 'critical',
        confidence: 0.9,
        target,
        title: `1 hard-coded secret in ${LEAKED_PATH}`,
        evidence: [{ source: 'source', ref: `${LEAKED_PATH}:6`, detail: "PAYMENTS_KEY = 'fa…00' (24 characters)" }],
        suggestion: 'Move the secret to config passed in at startup, rotate it, and remove it from git history.',
        related: [],
      },
    ]);
  });

  it('runAdapt_leakedSecret_reportNeverContainsTheValue', async () => {
    const report = await runAdapt(await contextWithSource('leaked-secret'), { settings, analysers: [createSecretExposureAnalyser(settings.analysers['secret-exposure'])], clock, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() });

    expect(report.findings).toHaveLength(1);
    expect(JSON.stringify(report)).not.toContain('fake-key-do-not-use-0000');
  });

  it('analyse_healthySource_returnsNoFindings', async () => {
    expect(await analyse(await contextWithSource('healthy'))).toEqual([]);
  });

  it.each([
    ['shortLiteral', "const API_KEY = 'short';"],
    ['nameWithoutLiteral', 'const apiKey = config.apiKey;'],
    ['unrelatedName', "const description = 'a long description of the tool';"],
  ])('analyse_%s_returnsNoFindings', async (_, line) => {
    expect(await analyse(await withLines(line))).toEqual([]);
  });

  it.each([
    ['openAi', `const client = createClient('sk-${'a'.repeat(20)}');`, `'sk…aa' (23 characters) looks like an sk- key`],
    ['github', `fetch(url, { headers: { auth: "ghp_${'b'.repeat(36)}" } });`, `'gh…bb' (40 characters) looks like a ghp_ key`],
    ['aws', `const id = 'AKIA${'C'.repeat(16)}';`, `'AK…CC' (20 characters) looks like an AKIA key`],
    ['propertyName', `  authToken: '${'d'.repeat(32)}',`, `authToken = 'dd…dd' (32 characters)`],
  ])('analyse_%s_isFlagged', async (_, line, detail) => {
    const findings = await analyse(await withLines('// header', line));

    expect(findings.flatMap((f) => f.evidence)).toEqual([{ source: 'source', ref: 'src/server.ts:2', detail }]);
  });

  it('analyse_keyShapeAddedInSettings_isFlagged', async () => {
    const section = settings.analysers['secret-exposure'];
    const withSlack = { ...section, keyShapes: [...section.keyShapes, { prefix: 'xoxb-', label: 'a Slack bot token' }] };
    const ctx = await withLines(`const bot = connect('xoxb-${'e'.repeat(20)}');`);

    expect(await analyse(ctx)).toEqual([]);
    expect(
      (await createSecretExposureAnalyser(withSlack).analyse(ctx, computeSignals(ctx.events), { clock, model: unusedModel() })).flatMap((f) => f.evidence),
    ).toEqual([{ source: 'source', ref: 'src/server.ts:1', detail: `'xo…ee' (25 characters) looks like a Slack bot token` }]);
  });

  it('runAdapt_withoutSource_skipsAnalyser', async () => {
    const ctx = await loadAdaptContextFixture({ mcp: 'healthy', config: 'healthy', logs: 'healthy' });

    const report = await runAdapt(ctx, { settings, analysers: [createSecretExposureAnalyser(settings.analysers['secret-exposure'])], clock, model: unusedModel(), deadLetters: createMemoryDeadLetterSink() });

    expect(report.skipped).toEqual([{ analyser: 'secret-exposure', reason: 'does not apply' }]);
  });
});
