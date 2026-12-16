import { type ApiSpec, findOperation, type Operation, operationKey } from './api-spec.js';
import { canonicalJson, isRecord } from './canonical-json.js';
import type { HttpMethod } from './http-method.js';
import type { ProbeObservation, ResponseShape, TrafficObservation } from './observation.js';
import { escapePointer, operationPointer, type Raw, rawOperation } from './raw-spec.js';
import type { SpecContext } from './spec-context.js';
import { byText, type FieldChange, isDeprecated } from './spec-delta.js';

export type ProbeSignal = {
  readonly operation: string;
  readonly collector: ProbeObservation['collector'];
  readonly lastSeen: string;
  readonly status: number;
  readonly documentedStatus: boolean;   // the newest spec lists the status
  readonly shape: readonly FieldChange[]; // against the documented response schema; empty when it matches
  readonly deprecation?: string;
  readonly sunset?: string;
};

export type TrafficSignal = {
  readonly method: HttpMethod;
  readonly path: string;
  readonly operation?: string;          // unset when no operation in the newest spec matches
  readonly count: number;
  readonly statuses: Readonly<Record<string, number>>;
  readonly firstSeen: string;
  readonly lastSeen: string;
};

export type ObservationSignals = { readonly probes: readonly ProbeSignal[]; readonly traffic: readonly TrafficSignal[] };

export type SignalWindow = { readonly now: Date; readonly trafficWindowHours: number };

const HOUR_MS = 3_600_000;
const NO_NEW_RESPONSE = 304;
const UNREACHABLE = 0;

const nameOf = (operation: Operation) => operation.operationId ?? operation.key;
const stringsOf = (value: unknown): readonly string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);
const propertiesOf = (schema: Raw): Raw => (isRecord(schema['properties']) ? schema['properties'] : {});

function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return groups;
}

function documentedResponse(spec: ApiSpec, operation: Operation, status: number): { readonly key: string; readonly response: Raw } | undefined {
  const responses = rawOperation(spec, operation)['responses'];
  if (!isRecord(responses)) return undefined;
  const code = String(status);
  for (const wanted of [code, `${code.charAt(0)}XX`, 'DEFAULT']) {
    const key = Object.keys(responses).find((k) => k.toUpperCase() === wanted);
    const response = key === undefined ? undefined : responses[key];
    if (key !== undefined && isRecord(response)) return { key, response };
  }
  return undefined;
}

function jsonMediaType(content: Raw, contentType: string | undefined): string | undefined {
  const base = contentType?.split(';')[0]?.trim().toLowerCase();
  const keys = Object.keys(content);
  return keys.find((k) => k.toLowerCase() === base && /json/i.test(k)) ?? keys.find((k) => /json/i.test(k));
}

function flatten(schema: Raw): Raw {
  const allOf = schema['allOf'];
  const members = Array.isArray(allOf) ? allOf.filter(isRecord).map(flatten) : [];
  return members.reduce<Raw>(
    (merged, member) => ({
      ...member,
      ...merged,
      properties: { ...propertiesOf(member), ...propertiesOf(merged) },
      required: [...stringsOf(merged['required']), ...stringsOf(member['required'])],
    }),
    schema,
  );
}

function documentedTypes(schema: Raw): readonly string[] | undefined {
  const type = schema['type'];
  const types = typeof type === 'string' ? [type] : Array.isArray(type) ? stringsOf(type) : isRecord(schema['properties']) ? ['object'] : schema['items'] === undefined ? undefined : ['array'];
  return types === undefined || schema['nullable'] !== true ? types : [...types, 'null'];
}

const accepts = (types: readonly string[], observed: ResponseShape['type']) => types.includes(observed) || (observed === 'integer' && types.includes('number'));

// Without unions, a oneOf or anyOf with no type of its own can't be checked, so it matches.
function compareShape(shape: ResponseShape, raw: unknown, location: string): FieldChange[] {
  if (!isRecord(raw)) return [];
  const schema = flatten(raw);
  const types = documentedTypes(schema);
  if (types === undefined) return [];
  if (!accepts(types, shape.type)) {
    const documented = schema['type'] ?? (types.length === 1 ? types[0] : types);
    return [{ location: `${location}/type`, change: 'type-changed', before: canonicalJson(documented), after: canonicalJson(shape.type) }];
  }
  if (shape.type === 'array') return shape.items === undefined ? [] : compareShape(shape.items, schema['items'], `${location}/items`);
  return shape.type === 'object' ? compareObject(shape.properties, schema, location) : [];
}

// A missing field counts only when required: one response can't show an optional field is gone.
function compareObject(observed: Readonly<Record<string, ResponseShape>>, schema: Raw, location: string): FieldChange[] {
  const documented = propertiesOf(schema);
  const at = (name: string) => `${location}/properties/${escapePointer(name)}`;
  const extra = schema['additionalProperties'];
  const missing = stringsOf(schema['required']).filter((name) => !Object.hasOwn(observed, name));
  return [
    ...missing.map((name): FieldChange =>
      Object.hasOwn(documented, name) ? { location: at(name), change: 'removed', before: canonicalJson(documented[name]) } : { location: at(name), change: 'removed' },
    ),
    ...Object.entries(observed).flatMap(([name, child]): FieldChange[] => {
      if (Object.hasOwn(documented, name)) return compareShape(child, documented[name], at(name));
      if (isRecord(extra)) return compareShape(child, extra, `${location}/additionalProperties`);
      return extra === true ? [] : [{ location: at(name), change: 'added', after: canonicalJson(child) }];
    }),
  ];
}

function shapeChanges(spec: ApiSpec, operation: Operation, probe: ProbeObservation): FieldChange[] {
  const documented = documentedResponse(spec, operation, probe.status);
  const content = documented?.response['content'];
  if (documented === undefined || probe.shape === undefined || !isRecord(content)) return [];
  const mediaType = jsonMediaType(content, probe.headers.contentType);
  const media = mediaType === undefined ? undefined : content[mediaType];
  if (mediaType === undefined || !isRecord(media)) return [];
  const location = `${operationPointer(operation)}/responses/${escapePointer(documented.key)}/content/${escapePointer(mediaType)}/schema`;
  return compareShape(probe.shape, media['schema'], location);
}

// The newest answered probe gives the headers; a 304 keeps the shape and status of the full response before it.
function probeSignal(spec: ApiSpec, probes: readonly ProbeObservation[]): ProbeSignal | undefined {
  const answered = [...probes].filter((p) => p.status !== UNREACHABLE).sort((a, b) => Date.parse(a.collectedAt) - Date.parse(b.collectedAt));
  const newest = answered.at(-1);
  const full = answered.findLast((p) => p.status !== NO_NEW_RESPONSE);
  const operation = newest === undefined ? undefined : findOperation(spec, newest.operation);
  if (newest === undefined || full === undefined || operation === undefined) return undefined;
  const { deprecation, sunset } = newest.headers;
  return {
    operation: newest.operation,
    collector: newest.collector,
    lastSeen: newest.collectedAt,
    status: full.status,
    documentedStatus: documentedResponse(spec, operation, full.status) !== undefined,
    shape: shapeChanges(spec, operation, full),
    ...(deprecation === undefined ? {} : { deprecation }),
    ...(sunset === undefined ? {} : { sunset }),
  };
}

function trafficSignal(spec: ApiSpec, traffic: readonly TrafficObservation[]): TrafficSignal | undefined {
  const [first] = traffic;
  if (first === undefined) return undefined;
  const statuses: Record<string, number> = {};
  for (const t of traffic) statuses[String(t.status)] = (statuses[String(t.status)] ?? 0) + t.count;
  let [firstSeen, lastSeen] = [first.hour, first.hour];
  for (const { hour } of traffic) {
    if (Date.parse(hour) < Date.parse(firstSeen)) firstSeen = hour;
    if (Date.parse(hour) > Date.parse(lastSeen)) lastSeen = hour;
  }
  const key = operationKey(first.method, first.path);
  const operation = spec.operations.find((o) => o.key === key);
  return {
    method: first.method,
    path: first.path,
    ...(operation === undefined ? {} : { operation: nameOf(operation) }),
    count: traffic.reduce((sum, t) => sum + t.count, 0),
    statuses,
    firstSeen,
    lastSeen,
  };
}

// Probes count per operation and collector, newest only. Traffic is summed over the window before `now`.
export function computeObservationSignals(ctx: SpecContext, { now, trafficWindowHours }: SignalWindow): ObservationSignals {
  const probes = ctx.observations.filter((o): o is ProbeObservation => o.kind === 'probe');
  const from = now.getTime() - trafficWindowHours * HOUR_MS;
  const traffic = ctx.observations.filter((o): o is TrafficObservation => o.kind === 'traffic' && Date.parse(o.hour) >= from && Date.parse(o.hour) < now.getTime());
  return {
    probes: [...groupBy(probes, (p) => `${p.operation}\n${p.collector}`)]
      .sort(([a], [b]) => byText(a, b))
      .flatMap(([, group]) => probeSignal(ctx.after, group) ?? []),
    traffic: [...groupBy(traffic, (t) => `${t.path}\n${t.method}`)]
      .sort(([a], [b]) => byText(a, b))
      .flatMap(([, group]) => trafficSignal(ctx.after, group) ?? []),
  };
}

const markedDeprecated = (spec: ApiSpec, name: string) => {
  const operation = findOperation(spec, name);
  return operation !== undefined && isDeprecated(spec, operation);
};

// True when a signal shows something the newest spec doesn't document.
export const signalsDisagree = ({ probes, traffic }: ObservationSignals, spec: ApiSpec): boolean =>
  probes.some((p) => !p.documentedStatus || p.shape.length > 0 || ((p.deprecation !== undefined || p.sunset !== undefined) && !markedDeprecated(spec, p.operation))) ||
  traffic.some((t) => t.operation === undefined);
