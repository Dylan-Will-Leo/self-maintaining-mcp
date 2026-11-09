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

const COMPOSITION_KEYWORDS = ['allOf', 'oneOf', 'anyOf'] as const;

const membersOf = (schema: Record<string, unknown>, keyword: string): readonly unknown[] => {
  const members = schema[keyword];
  return Array.isArray(members) ? (members as readonly unknown[]) : [];
};

// Identical members pair first, so a reorder is no change. The rest pair in order, and any left over are removed or added.
function compositionChanges(before: Record<string, unknown>, after: Record<string, unknown>, keyword: string, location: string, ancestors: readonly Pair[]): FieldChange[] {
  const [was, now] = [membersOf(before, keyword), membersOf(after, keyword)];
  const at = (index: number) => `${location}/${keyword}/${String(index)}`;
  const nowText = now.map(canonicalJson);
  const taken = new Set<number>();
  const unchanged = new Set<number>();
  was.forEach((member, index) => {
    const match = nowText.findIndex((text, i) => !taken.has(i) && text === canonicalJson(member));
    if (match !== -1) {
      taken.add(match);
      unchanged.add(index);
    }
  });
  const leftBefore = was.map((member, index) => ({ member, index })).filter(({ index }) => !unchanged.has(index));
  const leftAfter = now.map((member, index) => ({ member, index })).filter(({ index }) => !taken.has(index));
  return [
    ...leftBefore.slice(leftAfter.length).map(({ member, index }): FieldChange => ({ location: `${location}/${keyword}/${String(index)}`, change: 'removed', before: canonicalJson(member) })),
    ...leftAfter.slice(leftBefore.length).map(({ member, index }): FieldChange => ({ location: at(index), change: 'added', after: canonicalJson(member) })),
    ...leftAfter.slice(0, leftBefore.length).flatMap(({ member, index }, i) => walk(leftBefore[i]?.member, member, at(index), ancestors)),
  ];
}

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
    ...COMPOSITION_KEYWORDS.flatMap((keyword) => compositionChanges(before, after, keyword, location, path)),
    ...shared.flatMap((name) => walk(was[name], now[name], `${location}/properties/${escapePointer(name)}`, path)),
  ];
}

// Every field-level change between two resolved schemas. Locations are in `after`, or in `before` for removals.
export const diffSchemas = (before: unknown, after: unknown, location: string): FieldChange[] => walk(before, after, location, []);
