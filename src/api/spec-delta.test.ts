import { describe, expect, it } from 'vitest';
import healthyTools from '../../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import { loadApiFixture, loadBindingsFixture } from '../../test/fixtures.js';
import { type ApiSpec, checkBindings, computeSpecDelta, loadSpec } from './index.js';

const load = async (name: string) => loadSpec(await loadApiFixture(name));

const deltaBetween = async (beforeName: string, after: ApiSpec | string) => {
  const before = await load(beforeName);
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
});
