import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  type ApiSpec,
  type CollectorName,
  createMemoryObservationSink,
  loadSpec,
  type Observation,
  type Operation,
  phase0Collectors,
  runCollectors,
} from '../src/api/index.js';
import { loadApiFixture, loadGatewayLogFixture, loadSourceConfigFixture } from './fixtures.js';

export const FAKE_PROBE_KEY = 'fake-probe-key';

const SPEC_PATH = '/openapi.yaml';

const RecordedResponseSchema = z.strictObject({
  status: z.int().min(100).max(599),
  headers: z.record(z.string(), z.string()).optional(),
  body: z.unknown().optional(),
});

type RecordedResponse = z.infer<typeof RecordedResponseSchema> & { readonly etag: string };

export type FakeFailure = 'server-error' | 'network-error';

export type FakeApiOptions = {
  readonly sunset?: Readonly<Record<string, { readonly deprecatedAt: Date; readonly sunsetAt: Date }>>;
  readonly failWith?: Readonly<Record<string, FakeFailure>>;
};

export type FakeApi = {
  readonly fetch: typeof fetch;
  readonly requests: readonly Request[];
};

export type FakeApiSource = {
  readonly spec: ApiSpec;
  readonly specText: string;
  readonly responses: ReadonlyMap<string, string>;
};

type Reply = { readonly status: number; readonly headers: Readonly<Record<string, string>>; readonly body: string | null };

type Route = { readonly operation: Operation; readonly pattern: RegExp };

const etagOf = (text: string) => `"${createHash('sha256').update(text).digest('hex').slice(0, 16)}"`;

const escapeRegExp = (text: string) => text.replace(/[.*+?^$()|[\]\\]/g, '\\$&');

const pathPattern = (path: string) =>
  new RegExp(`^${path.split(/\{[^}]*\}/).map(escapeRegExp).join('[^/]+')}$`);

const operationName = (operation: Operation) => operation.operationId ?? operation.key;

const matchesEtag = (request: Request, etag: string) =>
  (request.headers.get('if-none-match') ?? '').split(',').some((tag) => [etag, '*'].includes(tag.trim()));

function documentedStatus(spec: ApiSpec, operation: Operation): number {
  const responses = spec.document.paths?.[operation.path]?.[operation.method]?.responses ?? {};
  const status = Object.keys(responses).find((key) => /^\d{3}$/.test(key));
  return status === undefined ? 200 : Number(status);
}

function parseJson(name: string, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`Recorded response ${name} is not JSON`, { cause: error });
  }
}

function parseRecordedResponses(spec: ApiSpec, responses: ReadonlyMap<string, string>): Map<string, RecordedResponse> {
  const known = new Set(spec.operations.map(operationName));
  return new Map(
    [...responses].map(([name, text]) => {
      if (!known.has(name)) throw new Error(`Recorded response ${name} names no operation in the spec`);
      const result = RecordedResponseSchema.safeParse(parseJson(name, text));
      if (!result.success) throw new Error(`Recorded response ${name}: ${z.prettifyError(result.error)}`);
      return [name, { ...result.data, etag: etagOf(text) }];
    }),
  );
}

function serverBases(spec: ApiSpec): URL[] {
  return (spec.document.servers ?? []).map((server) => new URL(server.url));
}

function relativePath(url: URL, bases: readonly URL[]): string | undefined {
  const base = bases.find((b) => b.origin === url.origin && url.pathname.startsWith(`${b.pathname}/`));
  return base === undefined ? undefined : url.pathname.slice(base.pathname.length);
}

export function fakeApiFrom({ spec, specText, responses }: FakeApiSource, options: FakeApiOptions = {}): FakeApi {
  const recorded = parseRecordedResponses(spec, responses);
  const routes: Route[] = spec.operations.map((operation) => ({ operation, pattern: pathPattern(operation.path) }));
  const bases = serverBases(spec);
  const specUrl = bases[0] === undefined ? undefined : new URL(SPEC_PATH, bases[0].origin).href;
  const specEtag = etagOf(specText);
  const requests: Request[] = [];

  const conditional = (request: Request, etag: string, { status, headers, body }: Reply) =>
    matchesEtag(request, etag)
      ? new Response(null, { status: 304, headers: { ...headers, etag } })
      : new Response(body, { status, headers: { ...headers, etag } });

  const answer = (request: Request, operation: Operation): Response => {
    const name = operationName(operation);
    if (request.headers.get('x-api-key') !== FAKE_PROBE_KEY) return new Response(null, { status: 401 });

    const failure = options.failWith?.[name];
    if (failure === 'network-error') throw new TypeError('fetch failed');
    if (failure === 'server-error') return new Response(null, { status: 500 });

    const sunset = options.sunset?.[name];
    const sunsetHeaders = sunset === undefined
      ? {}
      : { deprecation: `@${Math.floor(sunset.deprecatedAt.getTime() / 1000)}`, sunset: sunset.sunsetAt.toUTCString() };
    const response = recorded.get(name);
    if (response === undefined) {
      return conditional(request, etagOf(''), { status: documentedStatus(spec, operation), headers: sunsetHeaders, body: null });
    }
    const body = response.body === undefined ? null : JSON.stringify(response.body);
    return conditional(request, response.etag, { status: response.status, headers: { ...response.headers, ...sunsetHeaders }, body });
  };

  const handle = (request: Request): Response => {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.origin + url.pathname === specUrl) {
      return conditional(request, specEtag, { status: 200, headers: { 'content-type': 'application/yaml' }, body: specText });
    }
    const path = relativePath(url, bases);
    const route = path === undefined
      ? undefined
      : routes.find(({ operation, pattern }) => operation.method === request.method.toLowerCase() && pattern.test(path));
    return route === undefined ? new Response(null, { status: 404 }) : answer(request, route.operation);
  };

  return {
    fetch: (input, init) => {
      const request = new Request(input, init);
      requests.push(request);
      return Promise.resolve().then(() => handle(request));
    },
    get requests() {
      return [...requests];
    },
  };
}

export async function createFakeApi(fixture: string, options: FakeApiOptions = {}): Promise<FakeApi> {
  const specText = await loadApiFixture(fixture);
  const dir = fileURLToPath(new URL(`../fixtures/api/${fixture}/responses/`, import.meta.url));
  const files = (await readdir(dir)).filter((file) => file.endsWith('.json'));
  const responses = new Map(
    await Promise.all(files.map(async (file) => [basename(file, '.json'), await readFile(`${dir}${file}`, 'utf8')] as const)),
  );
  return fakeApiFrom({ spec: await loadSpec(specText), specText, responses }, options);
}

export type FixtureObservationsOptions = {
  readonly gateway?: string;                                    // a fixtures/gateway log, read by gateway-logs
  readonly collectors?: readonly CollectorName[];               // default: every phase 0 collector
  readonly runs?: number;                                       // a second run spends conditional requests: 304s
};

export const FIXTURE_COLLECTED_AT = new Date('2026-10-26T00:00:00.000Z');

// Runs the phase 0 collectors against the fake API; FIXTURE_COLLECTED_AT is their clock.
export async function collectFixtureObservations(fixture: string, { gateway, collectors, runs = 1 }: FixtureObservationsOptions = {}): Promise<Observation[]> {
  const api = await createFakeApi(fixture);
  const sink = createMemoryObservationSink();
  const readGatewayLog = gateway === undefined ? undefined : () => loadGatewayLogFixture(gateway);
  const source = await loadSourceConfigFixture(fixture);
  const chosen = phase0Collectors(readGatewayLog === undefined ? {} : { readGatewayLog }).filter((c) => collectors?.includes(c.name) ?? true);
  for (let run = 0; run < runs; run++) {
    await runCollectors(source, {
      collectors: chosen,
      sink,
      clock: () => FIXTURE_COLLECTED_AT,
      fetch: api.fetch,
      probeKeys: new Map([['ORDERS_SANDBOX_PROBE_KEY', FAKE_PROBE_KEY], ['ORDERS_PROBE_KEY', FAKE_PROBE_KEY]]),
      observations: [...sink.observations],
    });
  }
  return [...sink.observations];
}
