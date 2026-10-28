import type { ApiSpec } from './api-spec.js';
import type { Collector, CollectorDeps, CollectorResult, Skipped } from './collector.js';
import { InvalidSpec } from './invalid-spec.js';
import { loadSpec } from './load-spec.js';
import { COLLECTOR_NAMES, type CollectorName, type Observation, type SpecObservation } from './observation.js';
import type { ObservationSink } from './observation-log.js';
import type { ApiSourceConfig } from './source-config.js';

export type RunCollectorsDeps = Omit<CollectorDeps, 'spec'> & {
  readonly collectors: readonly Collector[];
  readonly sink: ObservationSink;
};

export type CollectorFailure = { readonly collector: CollectorName; readonly reason: string };

export type RunCollectorsSummary = {
  readonly collected: Readonly<Record<CollectorName, number>>;
  readonly skipped: readonly (Skipped & { readonly collector: CollectorName })[];
  readonly failed: readonly CollectorFailure[];
};

type SpecState = { readonly spec?: ApiSpec } | { readonly failure: string };

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const newestSpec = (observations: readonly Observation[]) =>
  observations.findLast((o): o is SpecObservation => o.kind === 'spec');

async function specState(observations: readonly Observation[]): Promise<SpecState> {
  const newest = newestSpec(observations);
  if (newest === undefined) return {};
  try {
    return { spec: await loadSpec(newest.spec) };
  } catch (error) {
    const reason = error instanceof InvalidSpec ? error.reason : messageOf(error);
    return { failure: `newest spec observation ${newest.ref} does not load: ${reason}` };
  }
}

export async function runCollectors(config: ApiSourceConfig, deps: RunCollectorsDeps): Promise<RunCollectorsSummary> {
  const { collectors, sink, ...collectorDeps } = deps;
  const applicable = collectors.filter((collector) => collector.appliesTo(config));
  const ordered = [...applicable.filter((c) => c.name === 'spec-source'), ...applicable.filter((c) => c.name !== 'spec-source')];

  const collected: Record<CollectorName, number> = Object.fromEntries(COLLECTOR_NAMES.map((name) => [name, 0])) as Record<CollectorName, number>;
  const skipped: (Skipped & { collector: CollectorName })[] = [];
  const failed: CollectorFailure[] = [];
  let observations = deps.observations;
  let state: SpecState | undefined;

  for (const collector of ordered) {
    if (collector.name !== 'spec-source') state ??= await specState(observations);
    if (state !== undefined && 'failure' in state) {
      failed.push({ collector: collector.name, reason: state.failure });
      continue;
    }
    let result: CollectorResult;
    try {
      result = await collector.collect(config, { ...collectorDeps, observations, ...(state?.spec === undefined ? {} : { spec: state.spec }) });
    } catch (error) {
      failed.push({ collector: collector.name, reason: messageOf(error) });
      continue;
    }
    for (const observation of result.observations) await sink.write(observation);
    observations = [...observations, ...result.observations];
    collected[collector.name] += result.observations.length;
    skipped.push(...result.skipped.map((s) => ({ ...s, collector: collector.name })));
  }
  return { collected, skipped, failed };
}
