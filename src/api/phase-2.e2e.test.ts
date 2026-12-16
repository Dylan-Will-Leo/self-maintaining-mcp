import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { describe, expect, it } from 'vitest';
import healthyTools from '../../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import { collectFixtureObservations, FIXTURE_COLLECTED_AT } from '../../test/fake-api.js';
import { createFakeModel, unusedModel } from '../../test/fake-model.js';
import { loadApiFixture, loadBindingsFixture, loadChangelogFixture, loadLlmFixture, loadSpecSettingsFixture } from '../../test/fixtures.js';
import { createMemoryDeadLetterSink, type MemoryDeadLetterSink } from '../shared/index.js';
import { type ApiAnalyserName, loadSpec, type Observation, phase2SpecAnalysers, runSpecAgent } from './index.js';

const settings = await loadSpecSettingsFixture();

type Run = {
  readonly after?: string;
  readonly observations?: readonly Observation[];
  readonly changelog?: string;
  readonly model?: BaseChatModel;
  readonly deadLetters?: MemoryDeadLetterSink;
};

const reportFor = async ({ after = 'v1', observations = [], changelog, model = unusedModel(), deadLetters = createMemoryDeadLetterSink() }: Run) =>
  runSpecAgent(
    {
      server: 'orders',
      before: await loadSpec(await loadApiFixture('v1')),
      after: await loadSpec(await loadApiFixture(after)),
      observations,
      bindings: await loadBindingsFixture('v1'),
      tools: healthyTools.tools,
      ...(changelog === undefined ? {} : { changelog }),
    },
    { settings, analysers: phase2SpecAnalysers(settings), clock: () => FIXTURE_COLLECTED_AT, model, deadLetters },
  );

const findingsOf = (report: Awaited<ReturnType<typeof reportFor>>) => report.findings.map((f) => [f.analyser, f.method, f.target.name, f.urgency]);

describe('API phase 2, end to end', () => {
  it('phase2SpecAnalysers_runsAllTwelveAnalysers', () => {
    expect(phase2SpecAnalysers(settings).map((a) => a.name)).toEqual([
      'removed-operations',
      'breaking-requests',
      'breaking-responses',
      'auth-changes',
      'deprecated-operations',
      'renamed-operations',
      'new-operations',
      'new-fields',
      'spec-drift',
      'deprecation-headers',
      'undocumented-operations',
      'changelog-review',
    ]);
  });

  it('runSpecAgent_v1WithRecordedResponsesAndHealthyGateway_reportsNothingAndMakesNoModelCall', async () => {
    const deadLetters = createMemoryDeadLetterSink();

    const report = await reportFor({ observations: await collectFixtureObservations('v1', { gateway: 'healthy' }), deadLetters });

    expect(report.findings).toEqual([]);
    expect(report.skipped).toEqual([]);
    expect(deadLetters.deadLetters).toEqual([]);
  });

  it('runSpecAgent_v1Drifted_reportsOnlyTheDriftOnGetOrder', async () => {
    const report = await reportFor({ observations: await collectFixtureObservations('v1-drifted') });

    expect(findingsOf(report)).toEqual([['spec-drift', 'rules', 'getOrder', 'high']]);
  });

  it('runSpecAgent_v1DeprecationHeader_reportsOnlyTheHeadersOnListOrders', async () => {
    const report = await reportFor({ observations: await collectFixtureObservations('v1-deprecation-header') });

    expect(findingsOf(report)).toEqual([['deprecation-headers', 'rules', 'listOrders', 'high']]);
  });

  it('runSpecAgent_undocumentedPathGateway_reportsOnlyTheHistoryPath', async () => {
    const model = createFakeModel({ 'undocumented-operations': await loadLlmFixture('undocumented-operations', 'valid') });

    const report = await reportFor({ observations: await collectFixtureObservations('v1', { gateway: 'undocumented-path' }), model });

    expect(findingsOf(report)).toEqual([
      ['undocumented-operations', 'rules', 'GET /orders/{}/history', 'low'],
      ['undocumented-operations', 'model', 'GET /orders/{}/history', 'low'],
    ]);
  });

  it('runSpecAgent_v2ChangelogOnly_reportsOnlyTheRateLimitOnListOrders', async () => {
    const model = createFakeModel({ 'changelog-review': await loadLlmFixture('changelog-review', 'valid') });

    const report = await reportFor({ after: 'v2-changelog-only', changelog: await loadChangelogFixture('v2-changelog-only'), model });

    expect(findingsOf(report)).toEqual([['changelog-review', 'model', 'listOrders', 'high']]);
  });

  it.each<[ApiAnalyserName, () => Promise<Run>]>([
    ['renamed-operations', () => Promise.resolve({ after: 'v2-renamed-operation' })],
    ['new-operations', () => Promise.resolve({ after: 'v2-added-endpoint' })],
    ['new-fields', () => Promise.resolve({ after: 'v2-new-field' })],
    ['undocumented-operations', async () => ({ observations: await collectFixtureObservations('v1', { gateway: 'undocumented-path' }) })],
  ])('runSpecAgent_malformed %s model output_isDeadLetteredAndItsRuleFindingsStay', async (analyser, run) => {
    const model = createFakeModel({ [analyser]: await loadLlmFixture(analyser, 'malformed') });
    const deadLetters = createMemoryDeadLetterSink();

    const report = await reportFor({ ...(await run()), model, deadLetters });

    expect(deadLetters.deadLetters).toEqual([expect.objectContaining({ analyser, method: 'model' })]);
    expect(report.deadLetters.map((d) => d.analyser)).toEqual([analyser]);
    const own = report.findings.filter((f) => f.analyser === analyser);
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((f) => f.method === 'rules')).toBe(true);
  });
});
