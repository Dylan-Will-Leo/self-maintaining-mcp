type Json = null | boolean | number | string | readonly Json[] | { readonly [key: string]: Json };

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// Dereferenced specs can be circular, so a value already on the path from the root is written as a marker.
function normalise(value: unknown, ancestors: readonly object[]): Json {
  if (typeof value !== 'object' || value === null) return value as Json;
  if (ancestors.includes(value)) return { $circular: true };
  const path = [...ancestors, value];
  if (Array.isArray(value)) return value.map((item) => normalise(item, path));
  const record = value as Record<string, unknown>;
  return Object.fromEntries(Object.keys(record).sort().map((key) => [key, normalise(record[key], path)]));
}

// JSON with sorted keys, so equal values give equal text.
export const canonicalJson = (value: unknown): string => JSON.stringify(normalise(value, []));
