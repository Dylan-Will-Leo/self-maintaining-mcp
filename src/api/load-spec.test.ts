import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { loadApiFixture, loadInvalidApiFixture } from '../../test/fixtures.js';
import { InvalidSpec, loadSpec, operationKey } from './index.js';

const aSpec = (paths: Record<string, unknown>, openapi = '3.1.0') =>
  stringify({ openapi, info: { title: 'Orders API', version: '1.0.0' }, paths });

const anOperation = (operationId: string) => ({ operationId, responses: { '200': { description: 'OK' } } });

const withPathParameter = (name: string, operation: Record<string, unknown>) => ({
  ...operation,
  parameters: [{ name, in: 'path', required: true, schema: { type: 'string' } }],
});

const withSchemaRef = (ref: string) =>
  aSpec({
    '/orders': {
      get: {
        operationId: 'listOrders',
        responses: { '200': { description: 'OK', content: { 'application/json': { schema: { $ref: ref } } } } },
      },
    },
  });

describe('operationKey', () => {
  it.each([
    ['get', '/orders', 'GET /orders'],
    ['get', '/orders/{orderId}', 'GET /orders/{}'],
    ['post', '/orders/{orderId}/refunds/{refundId}', 'POST /orders/{}/refunds/{}'],
  ] as const)('operationKey_%s%s_returns%s', (method, path, key) => {
    expect(operationKey(method, path)).toBe(key);
  });
});

describe('loadSpec', () => {
  it('loadSpec_v1_returnsFourOperationsInSpecOrder', async () => {
    const spec = await loadSpec(await loadApiFixture('v1'));

    expect(spec).toMatchObject({ title: 'Orders API', version: '1.0.0', openapi: '3.1' });
    expect(spec.operations).toEqual([
      { key: 'GET /orders', operationId: 'listOrders', method: 'get', path: '/orders' },
      { key: 'GET /orders/{}', operationId: 'getOrder', method: 'get', path: '/orders/{orderId}' },
      { key: 'DELETE /orders/{}', operationId: 'deleteOrder', method: 'delete', path: '/orders/{orderId}' },
      { key: 'POST /orders/{}/refunds', operationId: 'createRefund', method: 'post', path: '/orders/{orderId}/refunds' },
    ]);
  });

  it('loadSpec_v1_resolvesRefs', async () => {
    const spec = await loadSpec(await loadApiFixture('v1'));

    expect(spec.document.paths?.['/orders/{orderId}']?.get?.responses).toMatchObject({
      '200': { content: { 'application/json': { schema: { required: ['orderId', 'status', 'totalCents', 'customer'] } } } },
      '404': { description: 'No order has this id' },
    });
  });

  it('loadSpec_json_returnsSameSpecAsYaml', async () => {
    const yaml = await loadApiFixture('v1');

    expect(await loadSpec(JSON.stringify(parse(yaml)))).toEqual(await loadSpec(yaml));
  });

  it('loadSpec_openapi30_returnsSpec', async () => {
    const spec = await loadSpec(aSpec({ '/orders': { get: anOperation('listOrders') } }, '3.0.3'));

    expect(spec.openapi).toBe('3.0');
  });

  it('loadSpec_operationWithoutOperationId_returnsOperationWithKeyOnly', async () => {
    const spec = await loadSpec(aSpec({ '/orders': { get: { responses: { '200': { description: 'OK' } } } } }));

    expect(spec.operations).toEqual([{ key: 'GET /orders', method: 'get', path: '/orders' }]);
  });

  it('loadSpec_selfReferencingSchema_keepsCircularReference', async () => {
    const text = stringify({
      ...parse(withSchemaRef('#/components/schemas/Category')),
      components: {
        schemas: { Category: { type: 'object', properties: { parent: { $ref: '#/components/schemas/Category' } } } },
      },
    });

    const spec = await loadSpec(text);
    const schema = spec.document.components?.schemas?.['Category'] as { properties: { parent: unknown } };

    expect(schema.properties.parent).toBe(schema);
  });

  it.each([
    ['not-yaml', /YAML or JSON/],
    ['swagger-2', /OpenAPI 3\.0 or 3\.1/],
    ['broken-ref', /#\/components\/schemas\/Order/],
    ['external-ref', /external \$ref.*https:\/\/schemas\.orders\.example\.test\/order\.yaml/],
    ['duplicate-operation-id', /duplicate operationId getOrder/],
  ])('loadSpec_%s_throwsInvalidSpecNamingTheProblem', async (name, reason) => {
    const text = await loadInvalidApiFixture(name);

    await expect(loadSpec(text)).rejects.toThrow(InvalidSpec);
    await expect(loadSpec(text)).rejects.toThrow(reason);
  });

  it.each([
    ['a YAML scalar', 'just some text'],
    ['OpenAPI 3.2', aSpec({}, '3.2.0')],
    ['an openapi version that is not a string', stringify({ openapi: 3.1, info: { title: 'Orders API', version: '1.0.0' }, paths: {} })],
  ])('loadSpec_%s_throwsInvalidSpec', async (_, text) => {
    await expect(loadSpec(text)).rejects.toThrow(InvalidSpec);
  });

  it('loadSpec_schemaViolation_throwsInvalidSpec', async () => {
    const parameterWithoutIn = { ...anOperation('listOrders'), parameters: [{ name: 'status', schema: { type: 'string' } }] };

    await expect(loadSpec(aSpec({ '/orders': { get: parameterWithoutIn } }))).rejects.toThrow(InvalidSpec);
  });

  it('loadSpec_twoOperationsWithSameKey_throwsInvalidSpecNamingTheKey', async () => {
    const text = aSpec({
      '/orders/{id}': { get: withPathParameter('id', anOperation('getOrderById')) },
      '/orders/{orderId}': { get: withPathParameter('orderId', anOperation('getOrder')) },
    });

    await expect(loadSpec(text)).rejects.toThrow(/GET \/orders\/\{\}/);
  });

  it.each([
    ['a relative file', './order.yaml'],
    ['an existing absolute file', fileURLToPath(new URL('../../fixtures/api/v1/openapi.yaml', import.meta.url))],
    ['a file URL', new URL('../../fixtures/api/v1/openapi.yaml', import.meta.url).href],
  ])('loadSpec_externalRefTo%s_refusesWithoutReadingIt', async (_, ref) => {
    await expect(loadSpec(withSchemaRef(ref))).rejects.toThrow(/external \$ref/);
  });
});
