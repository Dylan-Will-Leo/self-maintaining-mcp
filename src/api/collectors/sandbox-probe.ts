import type { Operation } from '../api-spec.js';
import type { Collector, Skipped } from '../collector.js';
import type { HttpMethod } from '../http-method.js';
import type { ProbeObservation } from '../observation.js';
import { buildProbeRequest, operationName, type ProbeRequest, sendProbe } from './probe-request.js';

const METHOD_GROUP: Readonly<Record<HttpMethod, number>> = {
  get: 0,
  head: 0,
  options: 0,
  trace: 0,
  post: 1,
  put: 1,
  patch: 1,
  delete: 2,
};

const inProbeOrder = (operations: readonly Operation[]) =>
  [...operations].sort((a, b) => METHOD_GROUP[a.method] - METHOD_GROUP[b.method]);

export function createSandboxProbeCollector(): Collector {
  return {
    name: 'sandbox-probe',
    appliesTo: (config) => config.sandbox !== undefined,
    async collect(config, { clock, fetch, probeKeys, spec }) {
      const { sandbox } = config;
      if (sandbox === undefined) return { observations: [], skipped: [] };
      if (spec === undefined) throw new Error('no spec to probe: the observation log has no spec observation yet');
      const probeKey = probeKeys.get(sandbox.probeKeyEnv);
      if (probeKey === undefined || probeKey === '') throw new Error(`probe key ${sandbox.probeKeyEnv} is not set`);

      const built = inProbeOrder(spec.operations).map((operation) => ({
        name: operationName(operation),
        request: buildProbeRequest(spec, operation, sandbox.baseUrl),
      }));
      const callable = built.flatMap(({ request }) => (request === undefined ? [] : [request]));
      const toSend: readonly ProbeRequest[] = callable.slice(0, sandbox.maxCallsPerRun);
      const skipped: Skipped[] = [
        ...built.filter(({ request }) => request === undefined).map(({ name }) => ({ reason: 'no example' as const, subject: name })),
        ...callable.slice(sandbox.maxCallsPerRun).map(({ name }) => ({ reason: 'over budget' as const, subject: name })),
      ];

      const observations: ProbeObservation[] = [];
      for (const request of toSend) {
        observations.push(await sendProbe({ fetch, clock }, request, { probeKey, probeTag: config.probeTag }, 'sandbox-probe'));
      }
      return { observations, skipped };
    },
  };
}
