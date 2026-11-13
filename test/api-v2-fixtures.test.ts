import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import healthyTools from '../fixtures/mcp/healthy/expected-tools.json' with { type: 'json' };
import { checkBindings, loadSpec } from '../src/api/index.js';
import { loadApiFixture, loadBindingsFixture } from './fixtures.js';

const API_FIXTURES_DIR = fileURLToPath(new URL('../fixtures/api/', import.meta.url));

const ORDER = '/components/schemas/Order';
const ORDERS = '/paths/~1orders';
const ORDER_BY_ID = '/paths/~1orders~1{orderId}';
const REFUND_BODY = '/paths/~1orders~1{orderId}~1refunds/post/requestBody/content/application~1json/schema';

// The JSON pointers each fixture changes in the raw spec, beside info.version.
const CHANGES: Readonly<Record<string, readonly string[]>> = {
  'v2-removed-endpoint': [`${ORDER_BY_ID}/delete`],
  'v2-required-field': [`${REFUND_BODY}/properties/reason`, `${REFUND_BODY}/required`],
  'v2-removed-response-field': [`${ORDER}/properties/customer`, `${ORDER}/required`],
  'v2-changed-type': [`${ORDER}/properties/totalCents/type`],
  'v2-enum-changes': [`${ORDER}/properties/status/enum`],
  'v2-auth-changed': ['/components/securitySchemes/oauth', `${ORDER_BY_ID}/get/security`],
  'v2-deprecated-endpoint': [`${ORDERS}/get/deprecated`, `${ORDERS}/get/x-sunset`],
  'v2-renamed-operation': [`${ORDERS}/get/operationId`],
  'v2-added-endpoint': ['/paths/~1orders~1{orderId}~1cancel'],
  'v2-new-field': [`${ORDERS}/get/parameters`],
  'v2-unbound-change': [`${ORDER_BY_ID}/delete/parameters`],
};

const FIXTURES = Object.keys(CHANGES);

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

const escape = (key: string) => key.replaceAll('~', '~0').replaceAll('/', '~1');

// Arrays are compared whole: a changed parameter list is one change.
function changedPointers(before: unknown, after: unknown, pointer = ''): string[] {
  if (!isObject(before) || !isObject(after)) return isDeepStrictEqual(before, after) ? [] : [pointer];
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((key) =>
    changedPointers(before[key], after[key], `${pointer}/${escape(key)}`),
  );
}

const readRaw = async (fixture: string) => parse(await loadApiFixture(fixture)) as unknown;

describe('api v2 fixtures', () => {
  it.each(FIXTURES)('%s_loadsWithLoadSpec', async (fixture) => {
    const spec = await loadSpec(await loadApiFixture(fixture));

    expect(spec.version).toBe('2.0.0');
  });

  it.each(FIXTURES)('%s_comparedWithV1_changesOnlyWhatItsChangeSays', async (fixture) => {
    const [v1, v2] = await Promise.all([readRaw('v1'), readRaw(fixture)]);

    expect(changedPointers(v1, v2).sort()).toEqual(['/info/version', ...(CHANGES[fixture] ?? [])].sort());
  });

  it.each(FIXTURES)('%s_hasAOneLineChangeMd', async (fixture) => {
    const text = await readFile(`${API_FIXTURES_DIR}${fixture}/CHANGE.md`, 'utf8');

    expect(text.trim().split('\n')).toHaveLength(1);
  });

  it('v2UnboundChange_bindings_leaveDeleteOrderUnbound', async () => {
    const [v1, unbound] = await Promise.all([loadBindingsFixture('v1'), loadBindingsFixture('v2-unbound-change')]);
    const spec = await loadSpec(await loadApiFixture('v1'));

    const operations = checkBindings(unbound, spec, healthyTools.tools);

    expect(unbound.bindings).toEqual(v1.bindings.filter((b) => b.tool !== 'delete_order'));
    expect(operations.has('DELETE /orders/{}')).toBe(false);
  });
});
