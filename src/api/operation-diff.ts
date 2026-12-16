import type { ApiSpec, Operation } from './api-spec.js';
import { canonicalJson, isRecord } from './canonical-json.js';
import { escapePointer, operationPointer, type Raw, rawOperation, rawPathItem } from './raw-spec.js';
import { diffSchemas } from './schema-diff.js';
import type { FieldChange } from './spec-delta.js';

type Side = { readonly spec: ApiSpec; readonly operation: Operation };
export type OperationSchemaChanges = {
  readonly parameters: readonly FieldChange[];
  readonly requestBody: readonly FieldChange[];
  readonly responses: readonly FieldChange[];
};

const recordsOf = (value: unknown): readonly Raw[] => (Array.isArray(value) ? value.filter(isRecord) : []);
const sameParameter = (a: Raw, b: Raw) => a['in'] === b['in'] && a['name'] === b['name'];
const flag = (value: unknown) => (value === true ? 'true' : 'false');

// Path-level parameters, with the operation's own overriding them by `in` and `name`.
export function parametersOf({ spec, operation }: Side): readonly Raw[] {
  const own = recordsOf(rawOperation(spec, operation)['parameters']);
  const inherited = recordsOf(rawPathItem(spec, operation)['parameters']).filter((p) => !own.some((o) => sameParameter(o, p)));
  return [...inherited, ...own];
}

// Path parameter names are ignored, so those pair by position; the rest pair by `in` and `name`.
function pairParameters(before: readonly Raw[], after: readonly Raw[]) {
  const ofPath = (list: readonly Raw[]) => list.filter((p) => p['in'] === 'path');
  const others = (list: readonly Raw[]) => list.filter((p) => p['in'] !== 'path');
  const pathPairs = ofPath(before).flatMap((b, i) => {
    const a = ofPath(after)[i];
    return a === undefined ? [] : [[b, a] as const];
  });
  const otherPairs = others(before).flatMap((b) => {
    const a = others(after).find((candidate) => sameParameter(candidate, b));
    return a === undefined ? [] : [[b, a] as const];
  });
  const pairs = [...pathPairs, ...otherPairs];
  return {
    pairs,
    removed: before.filter((b) => !pairs.some(([x]) => x === b)),
    added: after.filter((a) => !pairs.some(([, y]) => y === a)),
  };
}

const parameterLocation = (base: string, parameter: Raw) => `${base}/parameters/${String(parameter['in'])}/${escapePointer(String(parameter['name']))}`;

function parameterChanges(before: Side, after: Side): FieldChange[] {
  const base = operationPointer(after.operation);
  const { pairs, removed, added } = pairParameters(parametersOf(before), parametersOf(after));
  const requiredChange = (b: Raw, a: Raw, location: string): FieldChange[] =>
    flag(b['required']) === flag(a['required'])
      ? []
      : [{ location, change: a['required'] === true ? 'required' : 'optional', before: flag(b['required']), after: flag(a['required']) }];
  return [
    ...removed.map((p): FieldChange => ({ location: parameterLocation(operationPointer(before.operation), p), change: 'removed', before: canonicalJson(p) })),
    ...added.flatMap((p): FieldChange[] => [
      { location: parameterLocation(base, p), change: 'added', after: canonicalJson(p) },
      ...(p['required'] === true ? [{ location: parameterLocation(base, p), change: 'required' as const, before: 'false', after: 'true' }] : []),
    ]),
    ...pairs.flatMap(([b, a]) => [
      ...requiredChange(b, a, parameterLocation(base, a)),
      ...diffSchemas(b['schema'], a['schema'], `${parameterLocation(base, a)}/schema`),
    ]),
  ];
}

// Media types in both are diffed; one in only one side is removed or added.
function contentChanges(before: unknown, after: unknown, beforeLocation: string, afterLocation: string): FieldChange[] {
  const [was, now] = [isRecord(before) ? before : {}, isRecord(after) ? after : {}];
  const at = (location: string, mediaType: string) => `${location}/content/${escapePointer(mediaType)}`;
  return [
    ...Object.keys(was).filter((m) => !(m in now)).map((m): FieldChange => ({ location: at(beforeLocation, m), change: 'removed', before: canonicalJson(was[m]) })),
    ...Object.keys(now).filter((m) => !(m in was)).map((m): FieldChange => ({ location: at(afterLocation, m), change: 'added', after: canonicalJson(now[m]) })),
    ...Object.keys(was)
      .filter((m) => m in now)
      .flatMap((m) => {
        const [b, a] = [was[m], now[m]];
        return diffSchemas(isRecord(b) ? b['schema'] : undefined, isRecord(a) ? a['schema'] : undefined, `${at(afterLocation, m)}/schema`);
      }),
  ];
}

function requestBodyChanges(before: Side, after: Side): FieldChange[] {
  const [beforeLocation, afterLocation] = [`${operationPointer(before.operation)}/requestBody`, `${operationPointer(after.operation)}/requestBody`];
  const [was, now] = [rawOperation(before.spec, before.operation)['requestBody'], rawOperation(after.spec, after.operation)['requestBody']];
  if (!isRecord(was) && !isRecord(now)) return [];
  if (!isRecord(now)) return [{ location: beforeLocation, change: 'removed', before: canonicalJson(was) }];
  if (!isRecord(was)) return [{ location: afterLocation, change: 'added', after: canonicalJson(now) }];
  const toggled: FieldChange[] =
    flag(was['required']) === flag(now['required'])
      ? []
      : [{ location: afterLocation, change: now['required'] === true ? 'required' : 'optional', before: flag(was['required']), after: flag(now['required']) }];
  return [...toggled, ...contentChanges(was['content'], now['content'], beforeLocation, afterLocation)];
}

function responseChanges(before: Side, after: Side): FieldChange[] {
  const [beforeBase, afterBase] = [`${operationPointer(before.operation)}/responses`, `${operationPointer(after.operation)}/responses`];
  const responsesOf = (side: Side) => {
    const responses = rawOperation(side.spec, side.operation)['responses'];
    return isRecord(responses) ? responses : {};
  };
  const [was, now] = [responsesOf(before), responsesOf(after)];
  const contentOf = (response: unknown) => (isRecord(response) ? response['content'] : undefined);
  return [
    ...Object.keys(was).filter((s) => !(s in now)).map((s): FieldChange => ({ location: `${beforeBase}/${escapePointer(s)}`, change: 'removed', before: canonicalJson(was[s]) })),
    ...Object.keys(now).filter((s) => !(s in was)).map((s): FieldChange => ({ location: `${afterBase}/${escapePointer(s)}`, change: 'added', after: canonicalJson(now[s]) })),
    ...Object.keys(was)
      .filter((s) => s in now)
      .flatMap((s) => contentChanges(contentOf(was[s]), contentOf(now[s]), `${beforeBase}/${escapePointer(s)}`, `${afterBase}/${escapePointer(s)}`)),
  ];
}

// Every field-level change inside one matched operation.
export const diffOperation = (before: Side, after: Side): OperationSchemaChanges => ({
  parameters: parameterChanges(before, after),
  requestBody: requestBodyChanges(before, after),
  responses: responseChanges(before, after),
});
