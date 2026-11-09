import { canonicalJson, isRecord } from './canonical-json.js';
import type { FieldChange } from './spec-delta.js';
import { escapePointer } from './raw-spec.js';

type Pair = readonly [object, object];

const stringsOf = (value: unknown): readonly string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);
const propertiesOf = (schema: Record<string, unknown>): Record<string, unknown> => (isRecord(schema['properties']) ? schema['properties'] : {});

const propertyChanges = (before: Record<string, unknown>, after: Record<string, unknown>, location: string): FieldChange[] => {
  const [was, now] = [propertiesOf(before), propertiesOf(after)];
  const at = (name: string) => `${location}/properties/${escapePointer(name)}`;
  return [
    ...Object.keys(was).filter((name) => !(name in now)).map((name) => ({ location: at(name), change: 'removed' as const, before: canonicalJson(was[name]) })),
    ...Object.keys(now).filter((name) => !(name in was)).map((name) => ({ location: at(name), change: 'added' as const, after: canonicalJson(now[name]) })),
  ];
};

// Compares the required lists, whether or not the property still exists.
const requiredChanges = (before: Record<string, unknown>, after: Record<string, unknown>, location: string): FieldChange[] => {
  const [was, now] = [stringsOf(before['required']), stringsOf(after['required'])];
  const at = (name: string) => `${location}/properties/${escapePointer(name)}`;
  return [
    ...now.filter((name) => !was.includes(name)).map((name) => ({ location: at(name), change: 'required' as const, before: 'false', after: 'true' })),
    ...was.filter((name) => !now.includes(name)).map((name) => ({ location: at(name), change: 'optional' as const, before: 'true', after: 'false' })),
  ];
};

const typeChanges = (before: Record<string, unknown>, after: Record<string, unknown>, location: string): FieldChange[] =>
  canonicalJson(before['type']) === canonicalJson(after['type'])
    ? []
    : [{ location: `${location}/type`, change: 'type-changed', before: canonicalJson(before['type']), after: canonicalJson(after['type']) }];

const enumChanges = (before: Record<string, unknown>, after: Record<string, unknown>, location: string): FieldChange[] => {
  const [was, now] = [Array.isArray(before['enum']) ? (before['enum'] as unknown[]).map(canonicalJson) : [], Array.isArray(after['enum']) ? (after['enum'] as unknown[]).map(canonicalJson) : []];
  const at = `${location}/enum`;
  return [
    ...was.filter((value) => !now.includes(value)).map((value) => ({ location: at, change: 'enum-removed' as const, before: value })),
    ...now.filter((value) => !was.includes(value)).map((value) => ({ location: at, change: 'enum-added' as const, after: value })),
  ];
};

// `ancestors` holds the before/after pairs on the path from the root: a repeat is a cycle, so the walk stops there.
function walk(before: unknown, after: unknown, location: string, ancestors: readonly Pair[]): FieldChange[] {
  if (!isRecord(before) || !isRecord(after)) return [];
  if (ancestors.some(([b, a]) => b === before && a === after)) return [];
  const path = [...ancestors, [before, after] as const];
  const [was, now] = [propertiesOf(before), propertiesOf(after)];
  const shared = Object.keys(was).filter((name) => name in now);
  return [
    ...propertyChanges(before, after, location),
    ...requiredChanges(before, after, location),
    ...typeChanges(before, after, location),
    ...enumChanges(before, after, location),
    ...walk(before['items'], after['items'], `${location}/items`, path),
    ...shared.flatMap((name) => walk(was[name], now[name], `${location}/properties/${escapePointer(name)}`, path)),
  ];
}

// Every field-level change between two resolved schemas. Locations are in `after`, or in `before` for removals.
export const diffSchemas = (before: unknown, after: unknown, location: string): FieldChange[] => walk(before, after, location, []);
