import { describe, expect, it } from 'vitest';
import healthyTools from '../../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import { loadApiFixture, loadBindingsFixture } from '../../test/fixtures.js';
import { type ApiSpec, checkBindings, computeSpecDelta, loadSpec } from './index.js';

const load = async (name: string) => loadSpec(await loadApiFixture(name));

const deltaBetween = async (beforeSpec: ApiSpec | string, after: ApiSpec | string) => {
  const before = typeof beforeSpec === 'string' ? await load(beforeSpec) : beforeSpec;
  const bindings = checkBindings(await loadBindingsFixture('v1'), before, healthyTools.tools);
  return computeSpecDelta(before, typeof after === 'string' ? await load(after) : after, bindings);
};

const SERVER_ADDED = `servers:
  - url: https://api.orders.example.test/v1
  - url: https://sandbox.orders.example.test/v1
  - url: https://eu.orders.example.test/v1
`;

describe('computeSpecDelta', () => {
  it('computeSpecDelta_v1AgainstItself_isEmpty', async () => {
    expect(await deltaBetween('v1', 'v1')).toEqual({ matched: [], added: [], removed: [], servers: [] });
  });

  it('computeSpecDelta_removedEndpoint_listsDeleteOrderWithItsTool', async () => {
    const delta = await deltaBetween('v1', 'v2-removed-endpoint');

    expect(delta.removed.map((o) => [o.operationId, o.tools])).toEqual([['deleteOrder', ['delete_order']]]);
    expect(delta.added).toEqual([]);
    expect(delta.matched).toEqual([]);
  });

  it('computeSpecDelta_addedEndpoint_listsCancelOrder', async () => {
    const delta = await deltaBetween('v1', 'v2-added-endpoint');

    expect(delta.added.map((o) => o.operationId)).toEqual(['cancelOrder']);
    expect(delta.removed).toEqual([]);
    expect(delta.matched).toEqual([]);
  });

  it('computeSpecDelta_renamedOperation_isOneMatchedDeltaWithPreviousId', async () => {
    const delta = await deltaBetween('v1', 'v2-renamed-operation');

    expect(delta.matched).toHaveLength(1);
    expect(delta.matched[0]?.operation.operationId).toBe('searchOrders');
    expect(delta.matched[0]?.previous.operationId).toBe('listOrders');
    expect(delta.matched[0]?.tools).toEqual(['list_orders']);
    expect(delta.removed).toEqual([]);
    expect(delta.added).toEqual([]);
  });

  it('computeSpecDelta_authChanged_givesSecurityChangeOnGetOrderOnly', async () => {
    const delta = await deltaBetween('v1', 'v2-auth-changed');

    expect(delta.matched.map((m) => m.operation.operationId)).toEqual(['getOrder']);
    const [getOrder] = delta.matched;
    const security = getOrder?.security ?? [];
    expect(security.map((c) => [c.change, c.before, c.after])).toEqual([
      ['removed', '{"apiKey":[]}', undefined],
      ['added', undefined, '{"oauth":["orders:read"]}'],
    ]);
    expect(security.every((c) => c.location === '/paths/~1orders~1{orderId}/get/security')).toBe(true);
    expect(getOrder?.deprecated).toBe(false);
    expect(getOrder?.tools).toEqual(['create_refund', 'get_order']);
  });

  it('computeSpecDelta_deprecatedEndpoint_givesDeprecatedOnListOrdersOnly', async () => {
    const delta = await deltaBetween('v1', 'v2-deprecated-endpoint');

    expect(delta.matched.map((m) => [m.operation.operationId, m.deprecated, m.security])).toEqual([['listOrders', true, []]]);
  });

  it('computeSpecDelta_alreadyDeprecatedBefore_isNotNewlyDeprecated', async () => {
    const deprecated = await load('v2-deprecated-endpoint');

    expect((await deltaBetween('v2-deprecated-endpoint', deprecated)).matched).toEqual([]);
  });

  it('computeSpecDelta_pathParameterRenamed_matchesEveryOperationWithEmptyDelta', async () => {
    const text = (await loadApiFixture('v1')).replaceAll('{orderId}', '{id}').replaceAll('name: orderId', 'name: id');

    expect(await deltaBetween('v1', await loadSpec(text))).toEqual({ matched: [], added: [], removed: [], servers: [] });
  });

  it('computeSpecDelta_schemeDefinitionChangedUnderSameName_isTypeChanged', async () => {
    const text = (await loadApiFixture('v1')).replace('name: X-Api-Key', 'name: X-Key');

    const delta = await deltaBetween('v1', await loadSpec(text));

    expect(delta.matched.length).toBeGreaterThan(0);
    expect(delta.matched.flatMap((m) => m.security.map((c) => c.change))).toEqual(
      expect.arrayContaining(['type-changed']),
    );
    expect(delta.matched.flatMap((m) => m.security).every((c) => c.change === 'type-changed')).toBe(true);
  });

  it('computeSpecDelta_serverAdded_givesServersChange', async () => {
    const text = (await loadApiFixture('v1')).replace(/servers:\n( {2}- url: .*\n)+/, SERVER_ADDED);

    const delta = await deltaBetween('v1', await loadSpec(text));

    expect(delta.servers.map((c) => [c.change, c.after])).toEqual([['added', '"https://eu.orders.example.test/v1"']]);
    expect(delta.matched).toEqual([]);
  });

  it('computeSpecDelta_serverRemoved_givesServersChangeWithBefore', async () => {
    const delta = await deltaBetween('v1', await loadSpec((await loadApiFixture('v1')).replace(/ {2}- url: https:\/\/sandbox.*\n/, '')));

    expect(delta.servers.map((c) => [c.change, c.before])).toEqual([['removed', '"https://sandbox.orders.example.test/v1"']]);
  });

  it('computeSpecDelta_matchedOperations_areSortedByOperationKey', async () => {
    const deprecatedAll = (await loadApiFixture('v1')).replaceAll(/operationId: (\w+)/g, 'operationId: $1\n      deprecated: true');

    const delta = await deltaBetween('v1', await loadSpec(deprecatedAll));

    const keys = delta.matched.map((m) => m.operation.key);
    expect(keys).toEqual([...keys].sort());
    expect(keys.length).toBeGreaterThan(1);
  });

  it('computeSpecDelta_unboundOperationChange_hasNoTools', async () => {
    const before = await load('v1');

    const delta = computeSpecDelta(before, await load('v2-auth-changed'), new Map());

    expect(delta.matched[0]?.tools).toEqual([]);
  });

  describe('schema changes', () => {
    const PATH = '/paths/~1orders~1{orderId}';
    const JSON_SCHEMA = 'content/application~1json/schema';
    const matchedSummary = async (name: string): Promise<Record<string, unknown>> =>
      Object.fromEntries(
        (await deltaBetween('v1', name)).matched.map((m): [string, unknown] => [
          String(m.operation.operationId),
          {
            parameters: m.parameters.map((c) => [c.change, c.location]),
            requestBody: m.requestBody.map((c) => [c.change, c.location]),
            responses: m.responses.map((c) => [c.change, c.location]),
          },
        ]),
      );

    it('computeSpecDelta_requiredField_givesAddedAndRequiredForReasonOnly', async () => {
      const location = `${PATH}~1refunds/post/requestBody/${JSON_SCHEMA}/properties/reason`;

      expect(await matchedSummary('v2-required-field')).toEqual({
        createRefund: { parameters: [], requestBody: [['added', location], ['required', location]], responses: [] },
      });
    });

    it('computeSpecDelta_removedResponseField_givesRemovedAndOptionalThroughSharedRef', async () => {
      const summary = await matchedSummary('v2-removed-response-field');

      const field = `${JSON_SCHEMA}/properties/customer`;
      const listField = `${JSON_SCHEMA}/properties/orders/items/properties/customer`;
      expect(summary).toEqual({
        getOrder: { parameters: [], requestBody: [], responses: [['removed', `${PATH}/get/responses/200/${field}`], ['optional', `${PATH}/get/responses/200/${field}`]] },
        listOrders: { parameters: [], requestBody: [], responses: [['removed', `/paths/~1orders/get/responses/200/${listField}`], ['optional', `/paths/~1orders/get/responses/200/${listField}`]] },
      });
    });

    it('computeSpecDelta_changedType_givesTypeChangedOnGetOrderAndListOrders', async () => {
      const delta = await deltaBetween('v1', 'v2-changed-type');

      expect(delta.matched.map((m) => [m.operation.operationId, m.responses.map((c) => [c.change, c.before, c.after])])).toEqual([
        ['listOrders', [['type-changed', '"integer"', '"number"']]],
        ['getOrder', [['type-changed', '"integer"', '"number"']]],
      ]);
      expect(delta.matched.flatMap((m) => [...m.parameters, ...m.requestBody])).toEqual([]);
    });

    it('computeSpecDelta_enumChanges_giveOnlyResponseEnumChangesNotTheStatusParameter', async () => {
      const delta = await deltaBetween('v1', 'v2-enum-changes');

      expect(delta.matched.flatMap((m) => m.responses.map((c) => c.change))).toEqual(['enum-removed', 'enum-added', 'enum-removed', 'enum-added']);
      expect(delta.matched.flatMap((m) => m.parameters)).toEqual([]);
    });

    it('computeSpecDelta_newField_givesAddedCurrencyParameterOnly', async () => {
      const delta = await deltaBetween('v1', 'v2-new-field');

      expect(delta.matched.map((m) => [m.operation.operationId, m.parameters.map((c) => [c.change, c.location])])).toEqual([
        ['listOrders', [['added', '/paths/~1orders/get/parameters/query/currency']]],
      ]);
      expect(delta.matched[0]?.responses).toEqual([]);
    });

    it('computeSpecDelta_unboundRequiredParameter_givesAddedAndRequired', async () => {
      const delta = await deltaBetween('v1', 'v2-unbound-change');

      expect(delta.matched[0]?.parameters.map((c) => c.change)).toEqual(['added', 'required']);
    });

    it('computeSpecDelta_removedStatusAndMediaType_areRemovedAtTheirPointers', async () => {
      const text = (await loadApiFixture('v1')).replace(/ {8}'422':\n {10}description: .*\n/, '');

      const delta = await deltaBetween('v1', await loadSpec(text));

      expect(delta.matched[0]?.responses.map((c) => [c.change, c.location])).toEqual([
        ['removed', '/paths/~1orders~1{orderId}~1refunds/post/responses/422'],
      ]);
    });

    it('computeSpecDelta_requestBodyOptionalToRequired_givesRequiredAtRequestBody', async () => {
      const text = (await loadApiFixture('v1')).replace('requestBody:\n        required: true', 'requestBody:\n        required: false');

      const delta = await deltaBetween(await loadSpec(text), 'v1');

      expect(delta.matched[0]?.requestBody.map((c) => [c.change, c.location])).toEqual([
        ['required', '/paths/~1orders~1{orderId}~1refunds/post/requestBody'],
      ]);
    });

    it('computeSpecDelta_selfReferencingOrder_diffsWithoutLooping', async () => {
      const withParent = (await loadApiFixture('v1')).replace(
        '        customer:\n          type: string\n          example: Fake Customer A',
        "        customer:\n          type: string\n          example: Fake Customer A\n        parent:\n          $ref: '#/components/schemas/Order'",
      );

      const delta = await deltaBetween('v1', await loadSpec(withParent));

      expect(delta.matched.flatMap((m) => m.responses.map((c) => c.change))).toEqual(['added', 'added']);
    });
  });
});
