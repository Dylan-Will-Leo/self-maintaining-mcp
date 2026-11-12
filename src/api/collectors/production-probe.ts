import type { ApiSpec, Operation } from '../api-spec.js';
import type { Collector, Skipped } from '../collector.js';
import type { HttpMethod } from '../http-method.js';
import type { Observation, ProbeObservation } from '../observation.js';
import { buildProbeRequest, operationName, sendProbe } from './probe-request.js';

const SAFE_METHODS: ReadonlySet<HttpMethod> = new Set(['get', 'head']);

const utcDate = (iso: string) => iso.slice(0, 10);

const isProductionProbe = (o: Observation): o is ProbeObservation => o.kind === 'probe' && o.collector === 'production-probe';

function findOperation(spec: ApiSpec, name: string): Operation {
  const operation = spec.operations.find((o) => o.operationId === name) ?? spec.operations.find((o) => o.key === name);
  if (operation === undefined) throw new Error(`production operation ${name} is not in the spec`);
  if (!SAFE_METHODS.has(operation.method)) {
    throw new Error(`production operation ${name} is ${operation.method.toUpperCase()}: only GET and HEAD are probed in production`);
  }
  return operation;
}

const lastEtag = (observations: readonly ProbeObservation[], name: string) =>
  observations.findLast((o) => o.operation === name && o.headers.etag !== undefined)?.headers.etag;

export function createProductionProbeCollector(): Collector {
  return {
    name: 'production-probe',
    appliesTo: (config) => config.production !== undefined,
    async collect(config, { clock, fetch, probeKeys, observations: log, spec }) {
      const { production } = config;
      if (production === undefined) return { observations: [], skipped: [] };
      if (spec === undefined) throw new Error('no spec to probe: the observation log has no spec observation yet');
      const operations = production.operations.map((name) => findOperation(spec, name));
      const probeKey = probeKeys.get(production.probeKeyEnv);
      if (probeKey === undefined || probeKey === '') throw new Error(`probe key ${production.probeKeyEnv} is not set`);

      const earlier = log.filter(isProductionProbe);
      const today = utcDate(clock().toISOString());
      const remaining = Math.max(0, production.dailyBudget - earlier.filter((o) => utcDate(o.collectedAt) === today).length);
      const built = operations.map((operation) => ({
        name: operationName(operation),
        request: buildProbeRequest(spec, operation, production.baseUrl),
      }));
      const callable = built.flatMap(({ request }) => (request === undefined ? [] : [request]));
      const skipped: Skipped[] = [
        ...built.filter(({ request }) => request === undefined).map(({ name }) => ({ reason: 'no example' as const, subject: name })),
        ...callable.slice(remaining).map(({ name }) => ({ reason: 'over budget' as const, subject: name })),
      ];

      const observations: ProbeObservation[] = [];
      for (const request of callable.slice(0, remaining)) {
        const etag = lastEtag(earlier, request.name);
        const conditional = etag === undefined ? {} : { 'If-None-Match': etag };
        observations.push(await sendProbe({ fetch, clock }, request, { probeKey, probeTag: config.probeTag }, 'production-probe', conditional));
      }
      return { observations, skipped };
    },
  };
}
