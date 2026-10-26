import type { ApiSpec } from './api-spec.js';
import type { Clock } from './clock.js';
import type { CollectorName, Observation } from './observation.js';
import type { ApiSourceConfig } from './source-config.js';

export type CollectorDeps = {
  readonly clock: Clock;
  readonly fetch: typeof fetch;
  readonly probeKeys: ReadonlyMap<string, string>;
  readonly observations: readonly Observation[];
  readonly spec?: ApiSpec;
};

export type Collector = {
  readonly name: CollectorName;
  appliesTo(config: ApiSourceConfig): boolean;
  collect(config: ApiSourceConfig, deps: CollectorDeps): Promise<Observation[]>;
};
