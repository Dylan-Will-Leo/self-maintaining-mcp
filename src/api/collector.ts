import type { ApiSpec } from './api-spec.js';
import type { Clock } from '../shared/index.js';
import type { CollectorName, Observation } from './observation.js';
import type { ApiSourceConfig } from './source-config.js';

export type CollectorDeps = {
  readonly clock: Clock;
  readonly fetch: typeof fetch;
  readonly probeKeys: ReadonlyMap<string, string>;
  readonly observations: readonly Observation[];
  readonly spec?: ApiSpec;
};

export const SKIP_REASONS = ['no example', 'over budget', 'unreadable'] as const;

export type SkipReason = (typeof SKIP_REASONS)[number];

export type Skipped = { readonly reason: SkipReason; readonly subject: string };

export type CollectorResult = { readonly observations: readonly Observation[]; readonly skipped: readonly Skipped[] };

export type Collector = {
  readonly name: CollectorName;
  appliesTo(config: ApiSourceConfig): boolean;
  collect(config: ApiSourceConfig, deps: CollectorDeps): Promise<CollectorResult>;
};
