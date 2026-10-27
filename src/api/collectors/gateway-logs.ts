import type { ApiSpec, Operation } from '../api-spec.js';
import type { Collector, Skipped } from '../collector.js';
import { HTTP_METHODS, type HttpMethod } from '../http-method.js';
import type { Observation, TrafficObservation } from '../observation.js';
import type { GatewayFieldMap } from '../source-config.js';
import { operationName } from './probe-request.js';

const HOUR_MS = 3_600_000;
const P95 = 0.95;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALL_DIGITS = /^\d+$/;
const LETTERS_AND_DIGITS = /^(?=.*[A-Za-z])(?=.*\d)[\w.~-]+$/;

export type GatewayLogsDeps = { readonly readLog: () => Promise<string> };

type LoggedRequest = { readonly hour: number; readonly method: HttpMethod; readonly path: string; readonly status: number; readonly durationMs: number };
type Route = { readonly operation: Operation; readonly pattern: RegExp };
type Line = { readonly kind: 'request'; readonly request: LoggedRequest } | { readonly kind: 'probe' } | { readonly kind: 'unreadable' };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const isHttpMethod = (value: string): value is HttpMethod => (HTTP_METHODS as readonly string[]).includes(value);

const fieldAt = (line: unknown, dottedPath: string): unknown =>
  dottedPath.split('.').reduce<unknown>((value, key) => (isRecord(value) && Object.hasOwn(value, key) ? value[key] : undefined), line);

const escapeRegExp = (text: string) => text.replace(/[.*+?^$()|[\]\\]/g, '\\$&');

const routesOf = (spec: ApiSpec): Route[] =>
  spec.operations.map((operation) => ({
    operation,
    pattern: new RegExp(`^${operation.path.split(/\{[^}]*\}/).map(escapeRegExp).join('[^/]+')}$`),
  }));

const basePaths = (spec: ApiSpec) =>
  (spec.document.servers ?? []).flatMap((server) => (URL.canParse(server.url) ? [new URL(server.url).pathname.replace(/\/$/, '')] : [])).filter((p) => p !== '');

const isIdLike = (segment: string) => ALL_DIGITS.test(segment) || UUID.test(segment) || LETTERS_AND_DIGITS.test(segment);

const collapseIds = (path: string) => path.split('/').map((segment) => (isIdLike(segment) ? '{}' : segment)).join('/');

function timestampOf(value: unknown): number | undefined {
  const ms = typeof value === 'number' ? value : typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isFinite(ms) ? ms : undefined;
}

function parseLine(text: string, fields: GatewayFieldMap, probeTag: string): Line {
  let line: unknown;
  try {
    line = JSON.parse(text);
  } catch {
    return { kind: 'unreadable' };
  }
  if (fields.probe !== undefined && fieldAt(line, fields.probe) === probeTag) return { kind: 'probe' };

  const ts = timestampOf(fieldAt(line, fields.ts));
  const method = fieldAt(line, fields.method);
  const uri = fieldAt(line, fields.path);
  const status = fieldAt(line, fields.status);
  const durationMs = fieldAt(line, fields.durationMs);
  const path = typeof uri === 'string' ? (uri.split(/[?#]/)[0] ?? '') : '';
  const lowerMethod = typeof method === 'string' ? method.toLowerCase() : '';
  if (
    ts === undefined ||
    !isHttpMethod(lowerMethod) ||
    !path.startsWith('/') ||
    typeof status !== 'number' || !Number.isInteger(status) || status < 100 || status > 599 ||
    typeof durationMs !== 'number' || !(durationMs >= 0)
  ) {
    return { kind: 'unreadable' };
  }
  return { kind: 'request', request: { hour: ts - (ts % HOUR_MS), method: lowerMethod, path, status, durationMs } };
}

function nearestRankP95(durations: readonly number[]): number {
  const sorted = [...durations].sort((a, b) => a - b);
  return sorted[Math.ceil(P95 * sorted.length) - 1] ?? 0;
}

const lastRecordedHour = (observations: readonly Observation[]) =>
  Math.max(-Infinity, ...observations.flatMap((o) => (o.kind === 'traffic' ? [Date.parse(o.hour)] : [])));

type TrafficKey = Omit<TrafficObservation, 'count' | 'p95Ms'>;

function pathMatcher(spec: ApiSpec) {
  const routes = routesOf(spec);
  const bases = basePaths(spec);
  return (method: HttpMethod, path: string): Pick<TrafficKey, 'path' | 'operation'> => {
    const base = bases.find((b) => path === b || path.startsWith(`${b}/`));
    const relative = base === undefined ? path : path.slice(base.length) || '/';
    const route = routes.find((r) => r.operation.method === method && r.pattern.test(relative));
    return route === undefined ? { path: collapseIds(relative) } : { path: route.operation.path, operation: operationName(route.operation) };
  };
}

function groupTraffic(requests: readonly LoggedRequest[], match: ReturnType<typeof pathMatcher>): TrafficObservation[] {
  const groups = new Map<string, { readonly key: TrafficKey; readonly durations: number[] }>();
  for (const { hour, method, path, status, durationMs } of requests) {
    const key: TrafficKey = { kind: 'traffic', collector: 'gateway-logs', hour: new Date(hour).toISOString(), method, ...match(method, path), status };
    const id = JSON.stringify([key.hour, key.method, key.path, key.status]);
    const group = groups.get(id) ?? { key, durations: [] };
    group.durations.push(durationMs);
    groups.set(id, group);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, { key, durations }]) => ({ ...key, count: durations.length, p95Ms: nearestRankP95(durations) }));
}

export function createGatewayLogsCollector({ readLog }: GatewayLogsDeps): Collector {
  return {
    name: 'gateway-logs',
    appliesTo: (config) => config.gateway !== undefined,
    async collect(config, { clock, observations, spec }) {
      const { gateway } = config;
      if (gateway === undefined) return { observations: [], skipped: [] };
      if (spec === undefined) throw new Error('no spec to match traffic against: the observation log has no spec observation yet');

      const after = lastRecordedHour(observations);
      const completeBefore = clock().getTime() - HOUR_MS;
      const parsed = (await readLog())
        .split(/\r?\n/)
        .map((text, index) => ({ text, number: index + 1 }))
        .filter(({ text }) => text.trim() !== '')
        .map(({ text, number }) => ({ number, line: parseLine(text, gateway.fields, config.probeTag) }));

      const skipped: Skipped[] = parsed
        .filter(({ line }) => line.kind === 'unreadable')
        .map(({ number }) => ({ reason: 'unreadable', subject: `line ${number}` }));
      const requests = parsed.flatMap(({ line }) =>
        line.kind === 'request' && line.request.hour > after && line.request.hour <= completeBefore ? [line.request] : [],
      );
      return { observations: groupTraffic(requests, pathMatcher(spec)), skipped };
    },
  };
}
