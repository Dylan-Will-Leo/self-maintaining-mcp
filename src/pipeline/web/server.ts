import { join } from 'node:path';
import { errorReason } from '../../shared/index.js';
import { type WebHandler, type WebRequest, type WebResponse, htmlResponse, notFound, textResponse } from './http.js';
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
  readonly stderr: (line: string) => void;
};

const STATIC_FILES: Readonly<Record<string, string>> = { 'app.css': 'text/css; charset=utf-8', 'app.js': 'text/javascript; charset=utf-8' };

type Route = (url: URL, request: WebRequest) => Promise<WebResponse> | undefined;

export function createWebServer(deps: WebServerDeps): WebHandler {
  const routes: readonly Route[] = [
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

// URL parsing resolves `..` away, so a request for /servers/%2e%2e/x would quietly become /x.
const hasDotSegment = (rawUrl: string): boolean => (rawUrl.split('?')[0] ?? '').split('/').some((segment) => /^(\.|%2e){1,2}$/i.test(segment));

function decodeSegment(segment: string): string | undefined {
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
}
