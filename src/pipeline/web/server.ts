import { join, resolve } from 'node:path';
import { z } from 'zod';
import { type Clock, errorReason } from '../../shared/index.js';
import type { Registry } from '../registry.js';
import { htmlResponse, jsonResponse, notFound, textResponse, type WebHandler, type WebRequest, type WebResponse } from './http.js';
import { createJobRunner, type JobEvent, type JobRunner } from './jobs.js';
import { renderFactoryProgressHtml } from './pages/factory-progress-html.js';
import { renderHomePage } from './pages/home-page.js';
import { renderReportPage } from './pages/report-page.js';
import { renderRunPage } from './pages/run-page.js';
import { renderServerPage } from './pages/server-page.js';
import { admit, isPlainName, SECURITY_HEADERS } from './security.js';
import { listServerFolders, readServerFolderView, type ServerFolderDeps, serverFolderNames } from './server-folders.js';

export type WebServerDeps = ServerFolderDeps & {
  readonly servers: string;  // the folder of server folders, absolute
  readonly port: number;  // the bound port, for the Host and Origin checks
  readonly token: string;
  readonly staticDir: string;  // web/ at the package root
  readonly commands: Registry;
  readonly clock: Clock;
  readonly newId: () => string;
  readonly stderr: (line: string) => void;
};

const JobRequestSchema = z.strictObject({ argv: z.array(z.string()).min(1), confirm: z.string().optional() });

const STATIC_FILES: Readonly<Record<string, string>> = { 'app.css': 'text/css; charset=utf-8', 'app.js': 'text/javascript; charset=utf-8' };

type Route = (url: URL, request: WebRequest) => Promise<WebResponse> | undefined;

export function createWebServer(deps: WebServerDeps): WebHandler {
  const jobs = createJobRunner(deps.commands, { ...deps, serverFolderOf: (path) => serverFolderOf(deps, path) });
  const routes: readonly Route[] = [
    (url, request) => (request.method === 'GET' && url.pathname === '/api/commands' ? Promise.resolve(jsonResponse(200, Object.values(deps.commands).map(({ info }) => info))) : undefined),
    (url, request) => (request.method === 'POST' && url.pathname === '/api/jobs' ? startJob(jobs, request) : undefined),
    (url, request) => (request.method === 'GET' && url.pathname.startsWith('/api/jobs/') ? jobPath(jobs, url.pathname.slice('/api/jobs/'.length)) : undefined),
    (url, request) => (request.method === 'GET' && url.pathname === '/' ? home(deps) : undefined),
    (url, request) => (request.method === 'GET' && url.pathname.startsWith('/static/') ? staticFile(deps, url.pathname.slice('/static/'.length)) : undefined),
    (url, request) => (request.method === 'GET' && url.pathname.startsWith('/servers/') ? serverPath(deps, url) : undefined),
  ];

  return async (request) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const admitted = admit(request, url, deps);
    if ('status' in admitted) return secured(admitted);
    if (hasDotSegment(request.url)) return secured(textResponse(403, 'Forbidden: outside --servers'), admitted.setCookie);
    let response: WebResponse;
    try {
      response = (await routes.reduce<Promise<WebResponse> | undefined>((found, route) => found ?? route(url, request), undefined)) ?? notFound();
    } catch (error) {
      deps.stderr(error instanceof Error && error.stack !== undefined ? error.stack : errorReason(error));
      response = textResponse(500, 'Internal error: see the ui command\'s output');
    }
    return secured(response, admitted.setCookie);
  };
}

const secured = (response: WebResponse, setCookie?: string): WebResponse => ({
  ...response,
  headers: { ...response.headers, ...SECURITY_HEADERS, ...(setCookie === undefined ? {} : { 'set-cookie': setCookie }) },
});

const home = async (deps: WebServerDeps): Promise<WebResponse> => htmlResponse(renderHomePage(await listServerFolders(deps.servers, deps)));

async function staticFile(deps: WebServerDeps, name: string): Promise<WebResponse> {
  const type = STATIC_FILES[name];
  if (type === undefined) return notFound();
  return { status: 200, headers: { 'content-type': type }, body: await deps.readFile(join(deps.staticDir, name)) };
}

// Each segment after /servers/ is one plain name: a server folder, then a file in it.
async function serverPath(deps: WebServerDeps, url: URL): Promise<WebResponse> {
  const segments = url.pathname.slice('/servers/'.length).split('/').map(decodeSegment);
  if (!segments.every((segment): segment is string => segment !== undefined && isPlainName(segment))) return textResponse(403, 'Forbidden: outside --servers');
  const [name, section, file, ...rest] = segments;
  if (name === undefined || rest.length > 0 || !(await serverFolderNames(deps.servers, deps)).includes(name)) return notFound();
  const folder = await readServerFolderView(deps.servers, name, deps);
  if (section === undefined) return htmlResponse(renderServerPage(folder));
  if (section === 'reports') {
    const report = folder.reports.find((entry) => entry.file === file);
    return report === undefined ? notFound() : htmlResponse(renderReportPage(folder, report));
  }
  if (section === 'runs') {
    const run = folder.runs.find((entry) => entry.file === `${file ?? ''}.json`);
    return run === undefined ? notFound() : htmlResponse(renderRunPage(folder, run));
  }
  return notFound();
}

async function serverFolderOf(deps: WebServerDeps, path: string): Promise<string | undefined> {
  return (await serverFolderNames(deps.servers, deps)).find((name) => join(deps.servers, name) === resolve(path));
}

async function startJob(jobs: JobRunner, request: WebRequest): Promise<WebResponse> {
  let body: unknown;
  try {
    body = JSON.parse(request.body);
  } catch {
    body = undefined;
  }
  const parsed = JobRequestSchema.safeParse(body);
  if (!parsed.success) return textResponse(400, 'The body must be JSON: { "argv": ["adapt", "--server", "<dir>"], "confirm"?: "<name>" }');
  const started = await jobs.start(parsed.data);
  return 'job' in started ? jsonResponse(201, started.job) : textResponse(started.status, started.message);
}

const SSE_HEADERS = { 'content-type': 'text/event-stream; charset=utf-8', 'x-accel-buffering': 'no' };

function dataOf(event: JobEvent): unknown {
  switch (event.type) {
    case 'stderr':
      return event.line;
    case 'progress':
      return { state: event.state, html: renderFactoryProgressHtml(event.state).html };
    case 'done':
      return event.job;
  }
}

const sse = (event: JobEvent): string => `event: ${event.type}\ndata: ${JSON.stringify(dataOf(event))}\n\n`;

async function* asSse(events: AsyncIterable<JobEvent>): AsyncIterable<string> {
  for await (const event of events) yield sse(event);
}

function jobPath(jobs: JobRunner, rest: string): Promise<WebResponse> {
  const [id = '', section, ...more] = rest.split('/');
  if (more.length > 0) return Promise.resolve(notFound());
  if (section === undefined) {
    const job = jobs.get(id);
    return Promise.resolve(job === undefined ? notFound() : jsonResponse(200, job));
  }
  const events = section === 'events' ? jobs.events(id) : undefined;
  return Promise.resolve(events === undefined ? notFound() : { status: 200, headers: SSE_HEADERS, body: '', events: asSse(events) });
}

// URL parsing resolves `..` away, so a request for /servers/%2e%2e/x would quietly become /x.
const hasDotSegment = (rawUrl: string): boolean => (rawUrl.split('?')[0] ?? '').split('/').some((segment) => /^(\.|%2e){1,2}$/i.test(segment));

function decodeSegment(segment: string): string | undefined {
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
}
