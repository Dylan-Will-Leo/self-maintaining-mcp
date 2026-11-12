import { describe, expect, it } from 'vitest';
import { loadSpec } from '../src/api/index.js';
import { createFakeApi, fakeApiFrom, FAKE_PROBE_KEY } from './fake-api.js';
import { loadApiFixture } from './fixtures.js';

const PRODUCTION = 'https://api.orders.example.test/v1';
const SANDBOX = 'https://sandbox.orders.example.test/v1';
const SPEC_URL = 'https://api.orders.example.test/openapi.yaml';

const withKey = (init: RequestInit = {}): RequestInit => ({
  ...init,
  headers: { 'X-Api-Key': FAKE_PROBE_KEY, ...(init.headers as Record<string, string> | undefined) },
});

describe('createFakeApi', () => {
  it('fetch_getOrderOnProduction_returnsRecordedResponseWithEtag', async () => {
    const api = await createFakeApi('v1');

    const response = await api.fetch(`${PRODUCTION}/orders/ord_1001`, withKey());

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(response.headers.get('etag')).toMatch(/^"[0-9a-f]{16}"$/);
    expect(await response.json()).toEqual({ orderId: 'ord_1001', status: 'open', totalCents: 4999, customer: 'Fake Customer A' });
  });

  it.each([
    ['listOrders on the sandbox', `${SANDBOX}/orders?status=open&limit=2`, 'GET', 200],
    ['createRefund', `${SANDBOX}/orders/ord_1001/refunds`, 'POST', 201],
    ['deleteOrder', `${SANDBOX}/orders/ord_1001`, 'DELETE', 200],
  ])('fetch_%s_returnsRecordedStatus', async (_, url, method, status) => {
    const api = await createFakeApi('v1');

    expect((await api.fetch(url, withKey({ method }))).status).toBe(status);
  });

  it.each([
    ['an unknown path', `${PRODUCTION}/customers`, 'GET'],
    ['a method the path does not have', `${PRODUCTION}/orders`, 'PUT'],
    ['a path outside the server base', 'https://api.orders.example.test/orders', 'GET'],
    ['an unlisted host', 'https://api.other.example.test/v1/orders', 'GET'],
  ])('fetch_%s_returns404', async (_, url, method) => {
    const api = await createFakeApi('v1');

    expect((await api.fetch(url, withKey({ method }))).status).toBe(404);
  });

  it.each([
    ['no key', {}],
    ['a wrong key', { headers: { 'X-Api-Key': 'fake-wrong-key' } }],
  ])('fetch_%s_returns401', async (_, init) => {
    const api = await createFakeApi('v1');

    expect((await api.fetch(`${PRODUCTION}/orders`, init)).status).toBe(401);
  });

  it('fetch_matchingIfNoneMatch_returns304WithNoBody', async () => {
    const api = await createFakeApi('v1');
    const etag = (await api.fetch(`${PRODUCTION}/orders`, withKey())).headers.get('etag') ?? '';

    const response = await api.fetch(`${PRODUCTION}/orders`, withKey({ headers: { 'If-None-Match': etag } }));

    expect(response.status).toBe(304);
    expect(response.headers.get('etag')).toBe(etag);
    expect(await response.text()).toBe('');
  });

  it('fetch_staleIfNoneMatch_returnsRecordedResponse', async () => {
    const api = await createFakeApi('v1');

    const response = await api.fetch(`${PRODUCTION}/orders`, withKey({ headers: { 'If-None-Match': '"0000000000000000"' } }));

    expect(response.status).toBe(200);
  });

  it('fetch_specUrl_servesSpecWithoutKey', async () => {
    const api = await createFakeApi('v1');

    const response = await api.fetch(SPEC_URL);

    expect(response.status).toBe(200);
    expect(await response.text()).toBe(await loadApiFixture('v1'));
  });

  it('fetch_specUrlWithMatchingIfNoneMatch_returns304', async () => {
    const api = await createFakeApi('v1');
    const etag = (await api.fetch(SPEC_URL)).headers.get('etag') ?? '';

    expect((await api.fetch(SPEC_URL, { headers: { 'If-None-Match': etag } })).status).toBe(304);
  });

  it('fetch_sunsetOperation_addsDeprecationAndSunsetHeaders', async () => {
    const api = await createFakeApi('v1', {
      sunset: { getOrder: { deprecatedAt: new Date('2026-10-01T00:00:00Z'), sunsetAt: new Date('2026-11-14T00:00:00Z') } },
    });

    const deprecated = await api.fetch(`${PRODUCTION}/orders/ord_1001`, withKey());
    const other = await api.fetch(`${PRODUCTION}/orders`, withKey());

    expect(deprecated.headers.get('deprecation')).toBe('@1790812800');
    expect(deprecated.headers.get('sunset')).toBe('Sat, 14 Nov 2026 00:00:00 GMT');
    expect([other.headers.get('deprecation'), other.headers.get('sunset')]).toEqual([null, null]);
  });

  it('fetch_failWithServerError_returns500', async () => {
    const api = await createFakeApi('v1', { failWith: { listOrders: 'server-error' } });

    expect((await api.fetch(`${PRODUCTION}/orders`, withKey())).status).toBe(500);
    expect((await api.fetch(`${PRODUCTION}/orders/ord_1001`, withKey())).status).toBe(200);
  });

  it('fetch_failWithNetworkError_rejects', async () => {
    const api = await createFakeApi('v1', { failWith: { listOrders: 'network-error' } });

    await expect(api.fetch(`${PRODUCTION}/orders`, withKey())).rejects.toThrow(TypeError);
  });

  it('requests_afterSeveralCalls_recordsEveryRequestInOrder', async () => {
    const api = await createFakeApi('v1', { failWith: { getOrder: 'network-error' } });

    await api.fetch(`${PRODUCTION}/orders`, withKey({ headers: { 'X-Probe': 'self-maintaining-mcp' } }));
    await api.fetch(`${PRODUCTION}/customers`);
    await api.fetch(`${PRODUCTION}/orders/ord_1001`, withKey()).catch(() => undefined);

    expect(api.requests.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual([
      'GET /v1/orders',
      'GET /v1/customers',
      'GET /v1/orders/ord_1001',
    ]);
    expect(api.requests[0]?.headers.get('x-probe')).toBe('self-maintaining-mcp');
  });

  it('requests_mutatedByCaller_doesNotChangeTheRecord', async () => {
    const api = await createFakeApi('v1');
    await api.fetch(`${PRODUCTION}/orders`, withKey());

    (api.requests as Request[]).length = 0;

    expect(api.requests).toHaveLength(1);
  });

  it('createFakeApi_unknownFixture_rejects', async () => {
    await expect(createFakeApi('does-not-exist')).rejects.toThrow(/ENOENT/);
  });
});

describe('fakeApiFrom', () => {
  it('fetch_operationWithNoRecordedResponse_returnsFirstDocumentedStatusWithNoBody', async () => {
    const specText = await loadApiFixture('v1');
    const api = fakeApiFrom({ spec: await loadSpec(specText), specText, responses: new Map() });

    const response = await api.fetch(`${SANDBOX}/orders/ord_1001/refunds`, withKey({ method: 'POST' }));

    expect(response.status).toBe(201);
    expect(await response.text()).toBe('');
  });

  it('fakeApiFrom_responseForUnknownOperation_throws', async () => {
    const specText = await loadApiFixture('v1');
    const spec = await loadSpec(specText);

    expect(() => fakeApiFrom({ spec, specText, responses: new Map([['cancelOrder', '{"status":200}']]) })).toThrow(/cancelOrder/);
  });

  it('fakeApiFrom_malformedRecordedResponse_throwsNamingTheOperation', async () => {
    const specText = await loadApiFixture('v1');
    const spec = await loadSpec(specText);

    expect(() => fakeApiFrom({ spec, specText, responses: new Map([['getOrder', '{"status":"ok"}']]) })).toThrow(/getOrder/);
    expect(() => fakeApiFrom({ spec, specText, responses: new Map([['getOrder', '{"status":']]) })).toThrow(/getOrder/);
  });
});
