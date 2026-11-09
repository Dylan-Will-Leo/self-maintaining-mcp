import type { ApiSpec, Operation } from '../api-spec.js';
import type { Clock } from '../../shared/index.js';
import type { ProbeObservation } from '../observation.js';
import { shapeOf } from '../response-shape.js';

const REQUEST_TIMEOUT_MS = 10_000;
const RESERVED_HEADERS = new Set(['x-api-key', 'x-probe', 'content-type', 'accept', 'if-none-match']);
const NO_BODY_STATUSES = new Set([204, 304]);

export type ProbeRequest = {
  readonly name: string;
  readonly url: string;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
};

export type ProbeAuth = { readonly probeKey: string; readonly probeTag: string };

export type ProbeDeps = { readonly fetch: typeof fetch; readonly clock: Clock };

type Holder = { readonly example?: unknown; readonly examples?: unknown; readonly schema?: unknown };
type Parameter = Holder & { readonly name: string; readonly in: string; readonly required?: boolean };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isParameter = (value: unknown): value is Parameter =>
  isRecord(value) && typeof value['name'] === 'string' && typeof value['in'] === 'string';

export const operationName = (operation: Operation): string => operation.operationId ?? operation.key;

function firstExample(examples: unknown): unknown {
  if (Array.isArray(examples)) return examples[0];
  if (!isRecord(examples)) return undefined;
  const first = Object.values(examples)[0];
  return isRecord(first) ? first['value'] : undefined;
}

function valueOf({ example, examples, schema }: Holder): unknown {
  const fromSchema = isRecord(schema) ? schema : {};
  const enumValues = fromSchema['enum'];
  return [
    example,
    firstExample(examples),
    fromSchema['example'],
    firstExample(fromSchema['examples']),
    fromSchema['default'],
    Array.isArray(enumValues) ? enumValues[0] : undefined,
  ].find((value) => value !== undefined);
}

function parametersOf(pathItem: Record<string, unknown>, operation: Record<string, unknown>): Parameter[] {
  const listed = (value: unknown) => (Array.isArray(value) ? value.filter(isParameter) : []);
  const own = listed(operation['parameters']);
  const inherited = listed(pathItem['parameters']).filter((p) => !own.some((o) => o.name === p.name && o.in === p.in));
  return [...inherited, ...own];
}

function jsonBody(operation: Record<string, unknown>): { readonly required: boolean; readonly value: unknown } | undefined {
  const requestBody = operation['requestBody'];
  if (!isRecord(requestBody)) return undefined;
  const content = isRecord(requestBody['content']) ? requestBody['content'] : {};
  const media = content['application/json'];
  return { required: requestBody['required'] === true, value: isRecord(media) ? valueOf(media) : undefined };
}

const asText = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));

export function buildProbeRequest(spec: ApiSpec, operation: Operation, baseUrl: string): ProbeRequest | undefined {
  const paths: unknown = spec.document.paths;
  const pathItem = isRecord(paths) ? paths[operation.path] : undefined;
  const raw = isRecord(pathItem) ? pathItem[operation.method] : undefined;
  if (!isRecord(pathItem) || !isRecord(raw)) return undefined;

  const valued = parametersOf(pathItem, raw).map((parameter) => ({ parameter, value: valueOf(parameter) }));
  const missing = valued.some(({ parameter, value }) => value === undefined && (parameter.required === true || parameter.in === 'path'));
  const body = jsonBody(raw);
  if (missing || valued.some(({ parameter }) => parameter.in === 'cookie' && parameter.required === true)) return undefined;
  if (body?.required === true && body.value === undefined) return undefined;

  const present = valued.filter(({ value }) => value !== undefined);
  const path = present
    .filter(({ parameter }) => parameter.in === 'path')
    .reduce((built, { parameter, value }) => built.replaceAll(`{${parameter.name}}`, encodeURIComponent(asText(value))), operation.path);
  const query = new URLSearchParams(
    present
      .filter(({ parameter }) => parameter.in === 'query')
      .flatMap(({ parameter, value }) => (Array.isArray(value) ? value : [value]).map((item): [string, string] => [parameter.name, asText(item)])),
  ).toString();
  const headers = Object.fromEntries(
    present
      .filter(({ parameter }) => parameter.in === 'header' && !RESERVED_HEADERS.has(parameter.name.toLowerCase()))
      .map(({ parameter, value }) => [parameter.name, asText(value)]),
  );
  const hasBody = body?.value !== undefined;

  return {
    name: operationName(operation),
    url: `${baseUrl}${path}${query === '' ? '' : `?${query}`}`,
    method: operation.method.toUpperCase(),
    headers: hasBody ? { ...headers, 'Content-Type': 'application/json' } : headers,
    ...(hasBody ? { body: JSON.stringify(body.value) } : {}),
  };
}

async function shapeOfResponse(response: Response): Promise<Pick<ProbeObservation, 'shape'>> {
  if (NO_BODY_STATUSES.has(response.status) || !/json/i.test(response.headers.get('content-type') ?? '')) return {};
  try {
    const text = await response.text();
    return text === '' ? {} : { shape: shapeOf(JSON.parse(text)) };
  } catch {
    return {};
  }
}

function headersOf(response: Response): ProbeObservation['headers'] {
  const entries = [
    ['contentType', response.headers.get('content-type')],
    ['deprecation', response.headers.get('deprecation')],
    ['etag', response.headers.get('etag')],
    ['sunset', response.headers.get('sunset')],
  ] as const;
  return Object.fromEntries(entries.filter(([, value]) => value !== null && value !== ''));
}

export async function sendProbe(
  { fetch, clock }: ProbeDeps,
  request: ProbeRequest,
  { probeKey, probeTag }: ProbeAuth,
  collector: ProbeObservation['collector'],
  extraHeaders: Readonly<Record<string, string>> = {},
): Promise<ProbeObservation> {
  const started = clock();
  const base = { kind: 'probe', collector, collectedAt: started.toISOString(), operation: request.name } as const;
  const elapsed = () => Math.max(0, clock().getTime() - started.getTime());
  let response: Response;
  try {
    response = await fetch(request.url, {
      method: request.method,
      headers: { ...request.headers, ...extraHeaders, Accept: 'application/json', 'X-Api-Key': probeKey, 'X-Probe': probeTag },
      ...(request.body === undefined ? {} : { body: request.body }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    return { ...base, status: 0, durationMs: elapsed(), headers: {} };
  }
  const shape = await shapeOfResponse(response);
  return { ...base, status: response.status, durationMs: elapsed(), headers: headersOf(response), ...shape };
}
