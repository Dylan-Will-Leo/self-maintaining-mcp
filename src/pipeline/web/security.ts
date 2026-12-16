import { timingSafeEqual } from 'node:crypto';
import { type WebRequest, type WebResponse, textResponse } from './http.js';

export type Guard = { readonly token: string; readonly port: number };

// Per port, so two web UIs on one machine don't overwrite each other's cookie: cookies ignore the port.
export const cookieName = (port: number): string => `smm-token-${port}`;

const hostsFor = (port: number): readonly string[] => [`127.0.0.1:${port}`, `localhost:${port}`];

const sameToken = (given: string | undefined, token: string): boolean =>
  given !== undefined && given.length === token.length && timingSafeEqual(Buffer.from(given), Buffer.from(token));

function cookieValue(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return value.join('=');
  }
  return undefined;
}

export type Admitted = { readonly setCookie?: string };

/** Admits a request from this machine's page, or says why not: a foreign Host, a cross-origin POST, or no token. */
export function admit(request: WebRequest, url: URL, { token, port }: Guard): Admitted | WebResponse {
  const hosts = hostsFor(port);
  if (!hosts.includes(request.headers.host ?? '')) return textResponse(403, 'Forbidden: unknown Host');
  if (request.method !== 'GET' && request.method !== 'HEAD' && !hosts.some((host) => request.headers.origin === `http://${host}`)) {
    return textResponse(403, 'Forbidden: cross-origin request');
  }
  if (sameToken(cookieValue(request.headers.cookie, cookieName(port)), token)) return {};
  if (sameToken(url.searchParams.get('token') ?? undefined, token)) {
    return { setCookie: `${cookieName(port)}=${token}; HttpOnly; SameSite=Strict; Path=/` };
  }
  return textResponse(403, 'Forbidden: open the URL the ui command printed');
}

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'content-security-policy': "default-src 'self'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
};

// A server folder or file named in a URL: one plain name, never a path.
export const isPlainName = (name: string): boolean => name !== '' && name !== '.' && name !== '..' && !/[/\\\0]/.test(name) && !name.startsWith('.');
