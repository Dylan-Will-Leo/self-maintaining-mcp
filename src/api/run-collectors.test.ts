import { describe, expect, it } from 'vitest';
import { loadApiFixture, loadSourceConfigFixture } from '../../test/fixtures.js';
import {
  type Collector,
  type CollectorDeps,
  type CollectorName,
  createMemoryObservationSink,
  type Observation,
  runCollectors,
  type RunCollectorsDeps,
  type Skipped,
  type SpecObservation,
} from './index.js';

const NOW = '2026-10-27T09:00:00.000Z';

const specObservation = (spec: string, ref = 'ref-1'): SpecObservation => ({
  kind: 'spec',
  collector: 'spec-source',
  collectedAt: NOW,
  origin: 'ci',
  ref,
  spec,
});

const trafficObservation: Observation = {
  kind: 'traffic',
  collector: 'gateway-logs',
  hour: '2026-10-27T08:00:00.000Z',
  method: 'get',
  path: '/orders',
  operation: 'listOrders',
  status: 200,
  count: 3,
  p95Ms: 90,
};

type FakeCollector = Collector & { readonly seen: CollectorDeps[] };

function fakeCollector(
  name: CollectorName,
  collect: (deps: CollectorDeps) => Promise<readonly Observation[]> = () => Promise.resolve([]),
  { applies = true, skipped = [] }: { applies?: boolean; skipped?: readonly Skipped[] } = {},
): FakeCollector {
  const seen: CollectorDeps[] = [];
  return {
    name,
    seen,
    appliesTo: () => applies,
    async collect(_, deps) {
      seen.push(deps);
      return { observations: await collect(deps), skipped };
    },
  };
}

async function run(collectors: readonly Collector[], observations: readonly Observation[] = []) {
  const sink = createMemoryObservationSink();
  const deps: RunCollectorsDeps = {
    clock: () => new Date(NOW),
    fetch: () => Promise.reject(new Error('no network in tests')),
    probeKeys: new Map(),
    observations,
    collectors,
    sink,
  };
  const summary = await runCollectors(await loadSourceConfigFixture('v1'), deps);
  return { summary, written: sink.observations };
}

describe('runCollectors', () => {
  it('runCollectors_specInLog_loadsNewestSpecForEveryCollector', async () => {
    const v1 = await loadApiFixture('v1');
    const older = specObservation('openapi: 3.1.0\ninfo: { title: Older, version: 0.9.0 }\npaths: {}\n', 'ref-0');
    const probe = fakeCollector('sandbox-probe');

    await run([probe], [older, specObservation(v1)]);

    expect(probe.seen[0]?.spec?.title).toBe('Orders API');
  });

  it('runCollectors_noSpecInLog_runsSpecSourceFirstAndGivesTheRestItsSpec', async () => {
    const v1 = await loadApiFixture('v1');
    const order: string[] = [];
    const probe = fakeCollector('sandbox-probe', () => (order.push('sandbox-probe'), Promise.resolve([])));
    const source = fakeCollector('spec-source', () => (order.push('spec-source'), Promise.resolve([specObservation(v1)])));

    await run([probe, source]);

    expect(order).toEqual(['spec-source', 'sandbox-probe']);
    expect(probe.seen[0]?.spec?.operations).toHaveLength(4);
    expect(probe.seen[0]?.observations).toEqual([specObservation(v1)]);
  });

  it('runCollectors_noSpecAnywhere_runsCollectorsWithoutSpec', async () => {
    const probe = fakeCollector('sandbox-probe');

    await run([probe]);

    expect(probe.seen[0]).not.toHaveProperty('spec');
  });

  it('runCollectors_everyCollectorSucceeds_writesAllObservationsAndCountsThem', async () => {
    const v1 = await loadApiFixture('v1');
    const gateway = fakeCollector('gateway-logs', () => Promise.resolve([trafficObservation, trafficObservation]));

    const { summary, written } = await run([gateway], [specObservation(v1)]);

    expect(written).toEqual([trafficObservation, trafficObservation]);
    expect(summary).toEqual({
      collected: { 'spec-source': 0, 'sandbox-probe': 0, 'production-probe': 0, 'gateway-logs': 2 },
      skipped: [],
      failed: [],
    });
  });

  it('runCollectors_collectorThrows_reportsItFailedAndRunsTheRest', async () => {
    const failing = fakeCollector('sandbox-probe', () => Promise.reject(new Error('probe key ORDERS_SANDBOX_PROBE_KEY is not set')));
    const gateway = fakeCollector('gateway-logs', () => Promise.resolve([trafficObservation]));

    const { summary, written } = await run([failing, gateway]);

    expect(written).toEqual([trafficObservation]);
    expect(summary.failed).toEqual([{ collector: 'sandbox-probe', reason: 'probe key ORDERS_SANDBOX_PROBE_KEY is not set' }]);
  });

  it('runCollectors_sinkFails_rejects', async () => {
    const gateway = fakeCollector('gateway-logs', () => Promise.resolve([trafficObservation]));
    const deps: RunCollectorsDeps = {
      clock: () => new Date(NOW),
      fetch,
      probeKeys: new Map(),
      observations: [],
      collectors: [gateway],
      sink: { write: () => Promise.reject(new Error('disk full')) },
    };

    await expect(runCollectors(await loadSourceConfigFixture('v1'), deps)).rejects.toThrow('disk full');
  });

  it('runCollectors_collectorDoesNotApply_isNotRun', async () => {
    const idle = fakeCollector('production-probe', undefined, { applies: false });

    const { summary } = await run([idle]);

    expect(idle.seen).toEqual([]);
    expect(summary.collected['production-probe']).toBe(0);
  });

  it('runCollectors_collectorSkipsOperations_reportsThemWithTheCollector', async () => {
    const budgeted = fakeCollector('production-probe', undefined, { skipped: [{ reason: 'over budget', subject: 'listOrders' }] });

    const { summary } = await run([budgeted]);

    expect(summary.skipped).toEqual([{ collector: 'production-probe', reason: 'over budget', subject: 'listOrders' }]);
  });

  it('runCollectors_newestSpecFailsToLoad_failsSpecDependentCollectorsOnly', async () => {
    const probe = fakeCollector('sandbox-probe');
    const source = fakeCollector('spec-source');

    const { summary } = await run([source, probe], [specObservation('swagger: "2.0"\n')]);

    expect(source.seen).toHaveLength(1);
    expect(probe.seen).toEqual([]);
    expect(summary.failed).toEqual([{ collector: 'sandbox-probe', reason: expect.stringMatching(/newest spec observation.*OpenAPI 3\.0 or 3\.1/) }]);
  });
});
