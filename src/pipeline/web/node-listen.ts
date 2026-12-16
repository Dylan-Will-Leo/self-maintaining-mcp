import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type Listen, PortInUse, type WebHandler, type WebRequest } from './http.js';

const HOST = '127.0.0.1';
const MAX_BODY_BYTES = 1024 * 1024;

export type StopSignals = { readonly once: (event: 'SIGINT', listener: () => void) => unknown };

class BodyTooLarge extends Error {}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new BodyTooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const headersOf = (request: IncomingMessage): WebRequest['headers'] =>
  Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name, Array.isArray(value) ? value.join(', ') : value]));

async function respond(handler: WebHandler, request: IncomingMessage, response: ServerResponse): Promise<void> {
  let body: string;
  try {
    body = await readBody(request);
  } catch (error) {
    response.writeHead(error instanceof BodyTooLarge ? 413 : 400).end();
    return;
  }
  const result = await handler({ method: request.method ?? 'GET', url: request.url ?? '/', headers: headersOf(request), body });
  response.writeHead(result.status, result.headers);
  if (result.events === undefined) {
    response.end(result.body);
    return;
  }
  response.write(result.body);
  const events = result.events[Symbol.asyncIterator]();
  response.on('close', () => void events.return?.());
  for (let next = await events.next(); next.done !== true; next = await events.next()) response.write(next.value);
  response.end();
}

const isAddressInUse = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'EADDRINUSE';

/** Serves on 127.0.0.1 until the first SIGINT. */
export function createNodeListen(signals: StopSignals): Listen {
  return (port, handlerFor) =>
    new Promise((resolve, reject) => {
      let handler: WebHandler | undefined;
      const server = createServer((request, response) => {
        if (handler === undefined) {
          response.writeHead(503).end();
          return;
        }
        respond(handler, request, response).catch(() => response.destroy());
      });
      server.once('error', (error) => { reject(isAddressInUse(error) ? new PortInUse(port, { cause: error }) : error); });
      server.listen(port, HOST, () => {
        const bound = (server.address() as AddressInfo).port;
        handler = handlerFor(bound);
        const closed = new Promise<void>((done) => {
          signals.once('SIGINT', () => {
            server.close(() => { done(); });
            server.closeAllConnections();
          });
        });
        resolve({ port: bound, closed });
      });
    });
}
