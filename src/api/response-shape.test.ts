import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseApiInput, ResponseShapeSchema, shapeOf } from './index.js';

const RESPONSES_DIR = fileURLToPath(new URL('../../fixtures/api/v1/responses/', import.meta.url));

const ORDER_SHAPE = {
  type: 'object',
  properties: { customer: { type: 'string' }, orderId: { type: 'string' }, status: { type: 'string' }, totalCents: { type: 'integer' } },
};

function scalarsOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(scalarsOf);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(scalarsOf);
  if (value === null) return [];
  return [typeof value === 'string' ? value : JSON.stringify(value)];
}

function nested(depth: number): unknown {
  let value: unknown = 'leaf';
  for (let i = 0; i < depth; i += 1) value = { child: value };
  return value;
}

function levelAt(shape: unknown, depth: number): unknown {
  let level = shape;
  for (let i = 0; i < depth; i += 1) level = (level as { properties: { child: unknown } }).properties.child;
  return level;
}

describe('shapeOf', () => {
  it.each([
    ['a string', 'Fake Customer A', { type: 'string' }],
    ['an integer', 4999, { type: 'integer' }],
    ['a fraction', 49.99, { type: 'number' }],
    ['a boolean', true, { type: 'boolean' }],
    ['null', null, { type: 'null' }],
    ['an empty array', [], { type: 'array' }],
    ['an empty object', {}, { type: 'object', properties: {} }],
  ])('shapeOf_%s_keepsOnlyTheType', (_, body, shape) => {
    expect(shapeOf(body)).toEqual(shape);
  });

  it('shapeOf_object_sortsKeys', () => {
    const shape = shapeOf({ totalCents: 4999, customer: 'Fake Customer A', status: 'open', orderId: 'ord_1001' });

    expect(JSON.stringify(shape)).toBe(JSON.stringify(ORDER_SHAPE));
  });

  it('shapeOf_arrayOfObjects_listsFieldsPresentInAnyItem', () => {
    const shape = shapeOf([{ orderId: 'ord_1001' }, { orderId: 'ord_1002', refundedAt: null }, { notes: [] }]);

    expect(shape).toEqual({
      type: 'array',
      items: { type: 'object', properties: { notes: { type: 'array' }, orderId: { type: 'string' }, refundedAt: { type: 'null' } } },
    });
  });

  it('shapeOf_nestedArrays_mergesItemsAtEveryLevel', () => {
    expect(shapeOf([[], [1], [2.5]])).toEqual({ type: 'array', items: { type: 'array', items: { type: 'number' } } });
  });

  it.each([
    ['integers then a fraction', [1, 2.5, 3]],
    ['a fraction then integers', [2.5, 1]],
  ])('shapeOf_%s_widensToNumber', (_, body) => {
    expect(shapeOf(body)).toEqual({ type: 'array', items: { type: 'number' } });
  });

  it('shapeOf_onlyIntegers_staysInteger', () => {
    expect(shapeOf([1, 2, 3])).toEqual({ type: 'array', items: { type: 'integer' } });
  });

  it.each([
    ['a string then an object', ['ord_1001', { orderId: 'ord_1002' }], { type: 'string' }],
    ['an object then a string', [{ orderId: 'ord_1002' }, 'ord_1001'], { type: 'object', properties: { orderId: { type: 'string' } } }],
    ['null then a string', [null, 'ord_1001'], { type: 'null' }],
  ])('shapeOf_conflictingItems%s_keepsFirstItemShape', (_, body, items) => {
    expect(shapeOf(body)).toEqual({ type: 'array', items });
  });

  it('shapeOf_leafAtDepth31_keepsItsType', () => {
    expect(levelAt(shapeOf(nested(31)), 31)).toEqual({ type: 'string' });
  });

  it('shapeOf_valueAtDepth32_becomesEmptyObject', () => {
    const shape = shapeOf(nested(40));

    expect(levelAt(shape, 31)).toEqual({ type: 'object', properties: { child: { type: 'object', properties: {} } } });
    expect(levelAt(shape, 32)).toEqual({ type: 'object', properties: {} });
  });

  it('shapeOf_hostilelyDeepBody_doesNotExhaustTheStack', () => {
    expect(() => shapeOf(nested(100_000))).not.toThrow();
  });

  it('shapeOf_protoKey_isKeptAsAnOrdinaryField', () => {
    const shape = shapeOf(JSON.parse('{"__proto__": {"polluted": true}}'));

    expect(Object.keys((shape as { properties: object }).properties)).toEqual(['__proto__']);
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  });

  it.each([['undefined', undefined], ['a function', () => 1], ['a bigint', 1n]])('shapeOf_%s_throws', (_, body) => {
    expect(() => shapeOf(body)).toThrow(TypeError);
  });

  it('shapeOf_everyV1RecordedResponse_holdsNoValueFromTheResponse', async () => {
    const files = await readdir(RESPONSES_DIR);
    const bodies = await Promise.all(
      files.map(async (file) => (JSON.parse(await readFile(`${RESPONSES_DIR}${file}`, 'utf8')) as { body: unknown }).body),
    );

    const leaks = bodies.flatMap((body) => {
      const canonical = JSON.stringify(shapeOf(body));
      return scalarsOf(body).filter((value) => canonical.includes(value));
    });

    expect(files).toHaveLength(4);
    expect(leaks).toEqual([]);
  });

  it('shapeOf_everyV1RecordedResponse_passesResponseShapeSchema', async () => {
    const files = await readdir(RESPONSES_DIR);

    for (const file of files) {
      const { body } = JSON.parse(await readFile(`${RESPONSES_DIR}${file}`, 'utf8')) as { body: unknown };
      expect(() => parseApiInput(ResponseShapeSchema, shapeOf(body), file)).not.toThrow();
    }
  });
});
