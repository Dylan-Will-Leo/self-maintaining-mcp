import type { ApiSpec, Operation } from './api-spec.js';
import { canonicalJson, isRecord } from './canonical-json.js';
import { diffOperation } from './operation-diff.js';
import { escapePointer, type Raw, rawOperation } from './raw-spec.js';

export type FieldChange = {
  readonly location: string;
  readonly change: 'removed' | 'added' | 'required' | 'optional' | 'type-changed' | 'enum-removed' | 'enum-added';
  readonly before?: string;
  readonly after?: string;
};

export type OperationDelta = {
  readonly operation: Operation;
  readonly previous: Operation;
  readonly parameters: readonly FieldChange[];
  readonly requestBody: readonly FieldChange[];
  readonly responses: readonly FieldChange[];
  readonly security: readonly FieldChange[];
  readonly deprecated: boolean;
  readonly tools: readonly string[];
};

export type SpecDelta = {
  readonly matched: readonly OperationDelta[];
  readonly added: readonly Operation[];
  readonly removed: readonly (Operation & { readonly tools: readonly string[] })[];
  readonly servers: readonly FieldChange[];
};

type Pair = { readonly before: Operation; readonly after: Operation };

export const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// Operations match by operationId first, then the rest by operation key.
function matchOperations(before: ApiSpec, after: ApiSpec) {
  const byId = before.operations.flatMap((previous) => {
    const next = after.operations.find((o) => previous.operationId !== undefined && o.operationId === previous.operationId);
    return next === undefined ? [] : [{ before: previous, after: next }];
  });
  const taken = (pairs: readonly Pair[]) => ({
    before: new Set(pairs.map((p) => p.before)),
    after: new Set(pairs.map((p) => p.after)),
  });
  const first = taken(byId);
  const byKey = before.operations.flatMap((previous) => {
    if (first.before.has(previous)) return [];
    const next = after.operations.find((o) => !first.after.has(o) && o.key === previous.key);
    return next === undefined ? [] : [{ before: previous, after: next }];
  });
  const pairs = [...byId, ...byKey];
  const matched = taken(pairs);
  return {
    pairs,
    removed: before.operations.filter((o) => !matched.before.has(o)),
    added: after.operations.filter((o) => !matched.after.has(o)),
  };
}

// The operation's own requirements, else the document's.
const effectiveSecurity = (spec: ApiSpec, operation: Raw): readonly Raw[] => {
  const own = operation['security'];
  const inherited = (spec.document as Raw)['security'];
  const requirements = Array.isArray(own) ? own : Array.isArray(inherited) ? inherited : [];
  return requirements.filter(isRecord);
};

// Scope order doesn't matter, so scopes are sorted before the requirement is compared.
const requirementKey = (requirement: Raw): string =>
  canonicalJson(Object.fromEntries(Object.entries(requirement).map(([name, scopes]) => [name, Array.isArray(scopes) ? [...(scopes as readonly unknown[])].sort() : scopes])));

// The operation's effective requirements as sorted canonical JSON, one string per requirement.
export const securityRequirements = (spec: ApiSpec, operation: Operation): readonly string[] =>
  effectiveSecurity(spec, rawOperation(spec, operation)).map(requirementKey).sort(byText);

const schemeDefinition = (spec: ApiSpec, name: string): string | undefined => {
  const schemes = (spec.document.components?.securitySchemes ?? {}) as Raw;
  return name in schemes ? canonicalJson(schemes[name]) : undefined;
};

const schemeNames = (requirements: readonly Raw[]) => requirements.flatMap((r) => Object.keys(r));

function securityChanges(before: ApiSpec, after: ApiSpec, pair: Pair): FieldChange[] {
  const previous = effectiveSecurity(before, rawOperation(before, pair.before));
  const next = effectiveSecurity(after, rawOperation(after, pair.after));
  const location = `/paths/${escapePointer(pair.after.path)}/${pair.after.method}/security`;
  const keysOf = (requirements: readonly Raw[]) => new Set(requirements.map(requirementKey));
  const [oldKeys, newKeys] = [keysOf(previous), keysOf(next)];
  const removed = [...oldKeys].filter((k) => !newKeys.has(k)).sort(byText);
  const added = [...newKeys].filter((k) => !oldKeys.has(k)).sort(byText);
  const names = [...new Set([...schemeNames(previous), ...schemeNames(next)])].sort(byText);
  const retyped = names.flatMap((name) => {
    const [was, now] = [schemeDefinition(before, name), schemeDefinition(after, name)];
    return was !== undefined && now !== undefined && was !== now
      ? [{ location: `/components/securitySchemes/${escapePointer(name)}`, change: 'type-changed' as const, before: was, after: now }]
      : [];
  });
  return [
    ...removed.map((key) => ({ location, change: 'removed' as const, before: key })),
    ...added.map((key) => ({ location, change: 'added' as const, after: key })),
    ...retyped,
  ];
}

export const isDeprecated = (spec: ApiSpec, operation: Operation) => rawOperation(spec, operation)['deprecated'] === true;

const serverUrls = (spec: ApiSpec): readonly string[] =>
  ((spec.document as Raw)['servers'] as readonly unknown[] | undefined)?.flatMap((s) => (isRecord(s) && typeof s['url'] === 'string' ? [s['url']] : [])) ?? [];

function serverChanges(before: ApiSpec, after: ApiSpec): FieldChange[] {
  const [oldUrls, newUrls] = [serverUrls(before), serverUrls(after)];
  return [
    ...oldUrls.flatMap((url, i) => (newUrls.includes(url) ? [] : [{ location: `/servers/${i}/url`, change: 'removed' as const, before: canonicalJson(url) }])),
    ...newUrls.flatMap((url, i) => (oldUrls.includes(url) ? [] : [{ location: `/servers/${i}/url`, change: 'added' as const, after: canonicalJson(url) }])),
  ];
}

// Computes the operation level of the delta once, for the orchestrator to hand to every analyser.
// `bindings` maps operation key to bound tools, as returned by `checkBindings` for `before`.
export function computeSpecDelta(before: ApiSpec, after: ApiSpec, bindings: ReadonlyMap<string, readonly string[]>): SpecDelta {
  const { pairs, removed, added } = matchOperations(before, after);
  const matched = pairs
    .map((pair): OperationDelta => ({
      operation: pair.after,
      previous: pair.before,
      ...diffOperation({ spec: before, operation: pair.before }, { spec: after, operation: pair.after }),
      security: securityChanges(before, after, pair),
      deprecated: !isDeprecated(before, pair.before) && isDeprecated(after, pair.after),
      tools: bindings.get(pair.before.key) ?? [],
    }))
    .filter((d) => d.parameters.length + d.requestBody.length + d.responses.length + d.security.length > 0 || d.deprecated || d.operation.operationId !== d.previous.operationId || d.operation.key !== d.previous.key)
    .sort((a, b) => byText(a.operation.key, b.operation.key));
  return {
    matched,
    added,
    removed: removed.map((operation) => ({ ...operation, tools: bindings.get(operation.key) ?? [] })),
    servers: serverChanges(before, after),
  };
}
