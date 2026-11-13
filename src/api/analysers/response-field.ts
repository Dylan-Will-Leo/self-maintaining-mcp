import { operationPointer } from '../raw-spec.js';
import type { OperationDelta } from '../spec-delta.js';

const COMPOSITION_KEYWORDS = new Set(['allOf', 'oneOf', 'anyOf']);

export const unescapePointer = (segment: string) => segment.replaceAll('~1', '/').replaceAll('~0', '~');

// A removed field is located in the old spec, so its pointer starts at the previous operation.
export function responseSegments(delta: OperationDelta, location: string): readonly string[] | undefined {
  const prefix = [delta.operation, delta.previous].map((o) => `${operationPointer(o)}/responses/`).find((p) => location.startsWith(p));
  return prefix === undefined ? undefined : location.slice(prefix.length).split('/').map(unescapePointer);
}

// `orders[].customer` from `properties/orders/items/properties/customer`.
export function fieldPath(schema: readonly string[]): string {
  const parts: string[] = [];
  for (let i = 0; i < schema.length; i++) {
    const segment = schema[i];
    if (segment === 'properties') parts.push(schema[++i] ?? '');
    else if (segment === 'items') parts.push(`${parts.pop() ?? ''}[]`);
    else if (segment !== undefined && COMPOSITION_KEYWORDS.has(segment)) i++;
  }
  return parts.join('.');
}
