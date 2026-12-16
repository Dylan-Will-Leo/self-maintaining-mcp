export type WebRequest = {
  readonly method: string;
  readonly url: string;  // the path and query, as the request line gives them
  readonly headers: Readonly<Record<string, string | undefined>>;  // lower-case names
  readonly body: string;
};

export type WebResponse = {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly events?: AsyncIterable<string>;  // written after body, chunk by chunk, until it ends or the client leaves
};

export type WebHandler = (request: WebRequest) => Promise<WebResponse>;

export type WebListener = { readonly port: number; readonly closed: Promise<void> };

// Binds 127.0.0.1 only. handlerFor gets the bound port, which differs from `port` when that is 0.
export type Listen = (port: number, handlerFor: (port: number) => WebHandler) => Promise<WebListener>;

export class PortInUse extends Error {
  constructor(readonly port: number, options?: ErrorOptions) {
    super(`port ${port} is taken: pass another with --port`, options);
    this.name = 'PortInUse';
  }
}

const TEXT = { 'content-type': 'text/plain; charset=utf-8' };

export const textResponse = (status: number, body: string): WebResponse => ({ status, headers: TEXT, body });

export const htmlResponse = (body: string): WebResponse => ({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body });

export const jsonResponse = (status: number, value: unknown): WebResponse => ({ status, headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify(value) });

export const notFound = (): WebResponse => textResponse(404, 'Not found');
