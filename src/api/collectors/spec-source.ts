import { createHash } from 'node:crypto';
import type { Collector } from '../collector.js';
import { loadSpec } from '../load-spec.js';
import type { Observation, SpecObservation } from '../observation.js';

const REQUEST_TIMEOUT_MS = 10_000;

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

const lastUrlRef = (observations: readonly Observation[]) =>
  observations.findLast((o): o is SpecObservation => o.kind === 'spec' && o.origin === 'url')?.ref;

export function createSpecSourceCollector(): Collector {
  return {
    name: 'spec-source',
    appliesTo: (config) => config.spec?.url !== undefined,
    async collect(config, { clock, fetch, observations }) {
      const url = config.spec?.url;
      if (url === undefined) return [];

      const lastRef = lastUrlRef(observations);
      const response = await fetch(url, {
        headers: { 'X-Probe': config.probeTag, ...(lastRef === undefined ? {} : { 'If-None-Match': lastRef }) },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (response.status === 304) return [];
      if (!response.ok) throw new Error(`spec URL answered ${response.status}`);

      const spec = await response.text();
      const ref = response.headers.get('etag') ?? sha256(spec);
      if (ref === lastRef) return [];
      await loadSpec(spec);
      return [{ kind: 'spec', collector: 'spec-source', collectedAt: clock().toISOString(), origin: 'url', ref, spec }];
    },
  };
}
