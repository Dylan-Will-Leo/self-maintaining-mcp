import { describe, expect, it } from 'vitest';
import { diffSchemas } from './schema-diff.js';

const summary = (changes: ReturnType<typeof diffSchemas>) => changes.map((c) => [c.change, c.location, c.before, c.after]);

describe('diffSchemas', () => {
  it('diffSchemas_identicalSchemas_isEmpty', () => {
    const schema = { type: 'object', required: ['a'], properties: { a: { type: 'string', enum: ['x'] } } };

    expect(diffSchemas(schema, schema, '/s')).toEqual([]);
  });

  it('diffSchemas_propertyAddedAndRemoved_listsBothWithTheirSchema', () => {
    const before = { type: 'object', properties: { old: { type: 'string' } } };
    const after = { type: 'object', properties: { fresh: { type: 'integer' } } };

    expect(summary(diffSchemas(before, after, '/s'))).toEqual([
      ['removed', '/s/properties/old', '{"type":"string"}', undefined],
      ['added', '/s/properties/fresh', undefined, '{"type":"integer"}'],
    ]);
  });

  it('diffSchemas_requiredListChanges_givesRequiredAndOptionalPerProperty', () => {
    const before = { type: 'object', required: ['a'], properties: { a: { type: 'string' }, b: { type: 'string' } } };
    const after = { type: 'object', required: ['b'], properties: { a: { type: 'string' }, b: { type: 'string' } } };

    expect(summary(diffSchemas(before, after, '/s'))).toEqual([
      ['required', '/s/properties/b', 'false', 'true'],
      ['optional', '/s/properties/a', 'true', 'false'],
    ]);
  });

  it('diffSchemas_requiredPropertyRemoved_givesRemovedAndOptional', () => {
    const before = { type: 'object', required: ['a'], properties: { a: { type: 'string' } } };
    const after = { type: 'object', properties: {} };

    expect(diffSchemas(before, after, '/s').map((c) => c.change)).toEqual(['removed', 'optional']);
  });

  it('diffSchemas_typeChanged_givesCanonicalBeforeAndAfter', () => {
    expect(summary(diffSchemas({ type: 'integer' }, { type: 'number' }, '/s'))).toEqual([
      ['type-changed', '/s/type', '"integer"', '"number"'],
    ]);
  });

  it('diffSchemas_enumValuesChanged_givesOneChangePerValue', () => {
    const before = { type: 'string', enum: ['open', 'refunded'] };
    const after = { type: 'string', enum: ['open', 'cancelled'] };

    expect(summary(diffSchemas(before, after, '/s'))).toEqual([
      ['enum-removed', '/s/enum', '"refunded"', undefined],
      ['enum-added', '/s/enum', undefined, '"cancelled"'],
    ]);
  });

  it('diffSchemas_arrayItemsChange_recursesIntoItems', () => {
    const before = { type: 'array', items: { type: 'object', properties: { a: { type: 'string' } } } };
    const after = { type: 'array', items: { type: 'object', properties: {} } };

    expect(diffSchemas(before, after, '/s').map((c) => [c.change, c.location])).toEqual([['removed', '/s/items/properties/a']]);
  });

  it('diffSchemas_nestedPropertyChange_usesEscapedPointer', () => {
    const before = { type: 'object', properties: { 'a/b': { type: 'integer' } } };
    const after = { type: 'object', properties: { 'a/b': { type: 'string' } } };

    expect(diffSchemas(before, after, '/s')[0]?.location).toBe('/s/properties/a~1b/type');
  });

  it('diffSchemas_selfReferencingSchema_terminates', () => {
    const make = (extra: Record<string, unknown>) => {
      const order: Record<string, unknown> = { type: 'object', properties: { id: { type: 'string' }, ...extra } };
      (order['properties'] as Record<string, unknown>)['parent'] = order;
      return order;
    };

    const changes = diffSchemas(make({}), make({ total: { type: 'integer' } }), '/s');

    expect(changes.map((c) => [c.change, c.location])).toEqual([['added', '/s/properties/total']]);
  });

  it('diffSchemas_addedSelfReferencingProperty_serialisesWithoutThrowing', () => {
    const parent: Record<string, unknown> = { type: 'object', properties: {} };
    (parent['properties'] as Record<string, unknown>)['parent'] = parent;

    const changes = diffSchemas({ type: 'object', properties: {} }, { type: 'object', properties: { parent } }, '/s');

    expect(changes.map((c) => c.change)).toEqual(['added']);
  });

  it('diffSchemas_missingSchemas_isEmpty', () => {
    expect(diffSchemas(undefined, undefined, '/s')).toEqual([]);
  });

  describe.each(['allOf', 'oneOf', 'anyOf'])('%s', (keyword) => {
    const member = (extra: Record<string, unknown> = {}) => ({ type: 'object', properties: { a: { type: 'string' }, ...extra } });

    it('diffSchemas_memberChanged_recursesIntoIt', () => {
      const before = { [keyword]: [member()] };
      const after = { [keyword]: [member({ b: { type: 'integer' } })] };

      expect(summary(diffSchemas(before, after, '/s'))).toEqual([['added', `/s/${keyword}/0/properties/b`, undefined, '{"type":"integer"}']]);
    });

    it('diffSchemas_memberReordered_isEmpty', () => {
      const [x, y] = [member(), { type: 'string' }];

      expect(diffSchemas({ [keyword]: [x, y] }, { [keyword]: [y, x] }, '/s')).toEqual([]);
    });

    it('diffSchemas_memberAddedAndRemoved_listsThemAtTheirIndex', () => {
      const [x, y] = [{ type: 'string' }, { type: 'integer' }];

      expect(summary(diffSchemas({ [keyword]: [x] }, { [keyword]: [x, y] }, '/s'))).toEqual([['added', `/s/${keyword}/1`, undefined, '{"type":"integer"}']]);
      expect(summary(diffSchemas({ [keyword]: [x, y] }, { [keyword]: [x] }, '/s'))).toEqual([['removed', `/s/${keyword}/1`, '{"type":"integer"}', undefined]]);
    });

    it('diffSchemas_keywordAbsentOnOneSide_listsEveryMember', () => {
      expect(diffSchemas({ type: 'object' }, { type: 'object', [keyword]: [{ type: 'string' }] }, '/s').map((c) => c.change)).toEqual(['added']);
    });
  });
});
