import type { ResponseShape } from './observation.js';

const MAX_DEPTH = 32;

type ObjectShape = Extract<ResponseShape, { type: 'object' }>;
type ArrayShape = Extract<ResponseShape, { type: 'array' }>;

const CAPPED: ObjectShape = { type: 'object', properties: {} };

const byKey = ([a]: readonly [string, unknown], [b]: readonly [string, unknown]) => (a < b ? -1 : a > b ? 1 : 0);

const objectShape = (entries: readonly (readonly [string, ResponseShape])[]): ObjectShape => ({
  type: 'object',
  properties: Object.fromEntries([...entries].sort(byKey)),
});

const arrayShape = (items: ResponseShape | undefined): ArrayShape => (items === undefined ? { type: 'array' } : { type: 'array', items });

function mergeObjects(first: ObjectShape, second: ObjectShape): ObjectShape {
  const extra = Object.entries(second.properties).filter(([key]) => !Object.hasOwn(first.properties, key));
  const merged = Object.entries(first.properties).map(([key, shape]): [string, ResponseShape] => {
    const other = Object.hasOwn(second.properties, key) ? second.properties[key] : undefined;
    return [key, other === undefined ? shape : merge(shape, other)];
  });
  return objectShape([...merged, ...extra]);
}

function merge(first: ResponseShape, second: ResponseShape): ResponseShape {
  if (first.type === 'object' && second.type === 'object') return mergeObjects(first, second);
  if (first.type === 'array' && second.type === 'array') {
    if (first.items === undefined || second.items === undefined) return arrayShape(first.items ?? second.items);
    return arrayShape(merge(first.items, second.items));
  }
  const numeric = ['integer', 'number'];
  if (first.type !== second.type && numeric.includes(first.type) && numeric.includes(second.type)) return { type: 'number' };
  return first;
}

function shapeAt(value: unknown, depth: number): ResponseShape {
  if (depth >= MAX_DEPTH) return CAPPED;
  if (value === null) return { type: 'null' };
  if (Array.isArray(value)) {
    const items: ResponseShape[] = value.map((item: unknown) => shapeAt(item, depth + 1));
    return arrayShape(items.reduce<ResponseShape | undefined>((merged, item) => (merged === undefined ? item : merge(merged, item)), undefined));
  }
  switch (typeof value) {
    case 'string':
      return { type: 'string' };
    case 'boolean':
      return { type: 'boolean' };
    case 'number':
      return { type: Number.isInteger(value) ? 'integer' : 'number' };
    case 'object':
      return objectShape(Object.entries(value).map(([key, child]) => [key, shapeAt(child, depth + 1)] as const));
    default:
      throw new TypeError(`shapeOf takes parsed JSON, not ${typeof value}`);
  }
}

export const shapeOf = (body: unknown): ResponseShape => shapeAt(body, 0);
