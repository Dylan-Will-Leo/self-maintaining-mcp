import type { ApiSpec, Operation } from './api-spec.js';
import { isRecord } from './canonical-json.js';
import { parametersOf } from './operation-diff.js';
import { rawOperation } from './raw-spec.js';

// What a model needs to tell two operations apart: names, never examples or values.
export type OperationSummary = {
  readonly key: string;
  readonly operationId?: string;
  readonly summary?: string;
  readonly parameters: readonly string[];      // `<in> <name>`
  readonly responseFields: readonly string[];  // `<status> <field path>`, such as `200 orders[].orderId`
};

const COMPOSITION_KEYWORDS = ['allOf', 'oneOf', 'anyOf'] as const;

// The spec is dereferenced with circular refs kept, so a schema already on the path stops the walk.
function fieldsOf(schema: unknown, prefix: string, ancestors: ReadonlySet<unknown>): readonly string[] {
  if (!isRecord(schema) || ancestors.has(schema)) return [];
  const path = new Set(ancestors).add(schema);
  const members = COMPOSITION_KEYWORDS.flatMap((keyword) => {
    const list = schema[keyword];
    return Array.isArray(list) ? list.flatMap((member) => fieldsOf(member, prefix, path)) : [];
  });
  if (isRecord(schema['items'])) return [...members, ...fieldsOf(schema['items'], `${prefix}[]`, path)];
  const properties = isRecord(schema['properties']) ? schema['properties'] : {};
  return [
    ...members,
    ...Object.entries(properties).flatMap(([name, property]) => {
      const field = prefix === '' ? name : `${prefix}.${name}`;
      return [field, ...fieldsOf(property, field, path)];
    }),
  ];
}

function responseFields(spec: ApiSpec, operation: Operation): readonly string[] {
  const responses = rawOperation(spec, operation)['responses'];
  if (!isRecord(responses)) return [];
  return Object.entries(responses).flatMap(([status, response]) => {
    const content = isRecord(response) && isRecord(response['content']) ? response['content'] : {};
    const fields = Object.values(content).flatMap((media) => (isRecord(media) ? fieldsOf(media['schema'], '', new Set()) : []));
    return [...new Set(fields)].map((field) => `${status} ${field}`);
  });
}

export function summariseOperation(spec: ApiSpec, operation: Operation): OperationSummary {
  const summary = rawOperation(spec, operation)['summary'];
  return {
    key: operation.key,
    ...(operation.operationId === undefined ? {} : { operationId: operation.operationId }),
    ...(typeof summary === 'string' ? { summary } : {}),
    parameters: parametersOf({ spec, operation }).map((p) => `${String(p['in'])} ${String(p['name'])}`),
    responseFields: responseFields(spec, operation),
  };
}
