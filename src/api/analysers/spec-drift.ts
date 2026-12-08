import { findingId } from '../../shared/index.js';
import { type ApiSpec, findOperation, type Operation } from '../api-spec.js';
import { isRecord } from '../canonical-json.js';
import type { RuleFinding } from '../finding.js';
import type { ProbeSignal } from '../observation-signals.js';
import { operationPointer, rawOperation } from '../raw-spec.js';
import type { SpecAnalyser } from '../spec-analyser.js';
import type { SpecContext } from '../spec-context.js';
import type { FieldChange } from '../spec-delta.js';
import type { SpecAnalyserSettings } from '../spec-settings.js';
import { fieldPath, unescapePointer } from './response-field.js';

const NAME = 'spec-drift';
const UNREACHABLE = 0;

type Settings = SpecAnalyserSettings<'spec-drift'>;

type Drift = { readonly breaks: boolean; readonly detail: string; readonly title: string; readonly tolerate: string; readonly ref: string; readonly extraField?: string };

export function createSpecDriftAnalyser(settings: Settings): SpecAnalyser {
  return {
    name: NAME,
    category: 'compatibility',
    appliesTo: () => true,
    analyse: (ctx, _delta, signals) => {
      const drifted = signals.probes.filter((p) => p.status !== UNREACHABLE && (!p.documentedStatus || p.shape.length > 0));
      const operations = [...new Set(drifted.map((p) => p.operation))];
      return Promise.resolve(
        operations.flatMap((name) => {
          const operation = findOperation(ctx.after, name);
          return operation === undefined ? [] : [toFinding(ctx, operation, name, drifted.filter((p) => p.operation === name), settings)];
        }),
      );
    },
  };
}

const code = (text: string) => `\`${text}\``;

// A canonical JSON value or schema, as the type name a reader expects.
function typeName(json: string | undefined): string | undefined {
  if (json === undefined) return undefined;
  const value: unknown = JSON.parse(json);
  const type = isRecord(value) ? value['type'] : value;
  return typeof type === 'string' ? type : Array.isArray(type) ? type.join(' | ') : undefined;
}

// `orders[].customer` from a response schema location. A map's values have no key in the location, so they read `map.*`.
function fieldOf(operation: Operation, change: FieldChange): string {
  const prefix = `${operationPointer(operation)}/responses/`;
  const schema = change.location
    .slice(prefix.length)
    .split('/')
    .map(unescapePointer)
    .slice(4)
    .flatMap((segment) => (segment === 'additionalProperties' ? ['properties', '*'] : [segment]));
  const field = fieldPath(change.change === 'type-changed' ? schema.slice(0, -1) : schema);
  return field === '' ? 'the body' : code(field);
}

function fieldDrift(operation: Operation, change: FieldChange, ref: string): Drift {
  const field = fieldOf(operation, change);
  const [before, after] = [typeName(change.before), typeName(change.after)];
  if (change.change === 'added') return { breaks: false, ref, extraField: field, detail: `${field} not in the schema`, title: `${field} is not in the schema`, tolerate: '' };
  if (change.change === 'type-changed') {
    const types = `documented as ${code(before ?? '?')}, returned as ${code(after ?? '?')}`;
    return { breaks: true, ref, detail: `${field} ${types}`, title: `${field} is ${types}`, tolerate: `${field} as ${code(after ?? '?')}` };
  }
  return { breaks: true, ref, detail: before === undefined ? `${field} missing` : `${field} missing, documented as ${code(before)}`, title: `${field} is missing`, tolerate: `a missing ${field}` };
}

function statusDrift(spec: ApiSpec, operation: Operation, signal: ProbeSignal, ref: string): Drift {
  const responses = rawOperation(spec, operation)['responses'];
  const documented = isRecord(responses) ? Object.keys(responses).map(code).join(', ') : '';
  const status = code(String(signal.status));
  return { breaks: true, ref, detail: `status ${status} not documented; documented: ${documented || 'none'}`, title: `status ${status} is undocumented`, tolerate: `status ${status}` };
}

function driftsOf(spec: ApiSpec, operation: Operation, signal: ProbeSignal): Drift[] {
  const ref = `${signal.collector} ${signal.operation} ${signal.lastSeen}`;
  return [...(signal.documentedStatus ? [] : [statusDrift(spec, operation, signal, ref)]), ...signal.shape.map((change) => fieldDrift(operation, change, ref))];
}

// Bindings name operations as the snapshot did; a tool counts when its name still finds this operation.
const boundTools = (ctx: SpecContext, operation: Operation): string[] =>
  ctx.bindings.bindings.filter(({ operations }) => operations.some((name) => findOperation(ctx.after, name)?.key === operation.key)).map(({ tool }) => tool).sort();

function toFinding(ctx: SpecContext, operation: Operation, name: string, signals: readonly ProbeSignal[], settings: Settings): RuleFinding {
  const drifts = signals.flatMap((signal) => driftsOf(ctx.after, operation, signal));
  const breaking = drifts.filter((d) => d.breaks);
  const lead = breaking[0] ?? drifts[0];
  const tools = boundTools(ctx, operation);
  const isBound = tools.length > 0;
  const toolList = tools.map(code).join(', ');
  const target = { kind: 'operation', name } as const;
  const distinct = new Set(drifts.map((d) => d.detail)).size;
  const more = distinct > 1 ? ` ${String(distinct - 1)} more drifted ${distinct === 2 ? 'field or status' : 'fields or statuses'}.` : '';
  const reads = isBound ? ` ${toolList} ${tools.length === 1 ? 'calls' : 'call'} it.` : ' No tool calls it.';
  const tolerate = [...new Set(breaking.map((d) => d.tolerate))].join(', ');
  const extras = [...new Set(drifts.flatMap((d) => d.extraField ?? []))].join(', ');
  return {
    id: findingId(NAME, target),
    analyser: NAME,
    category: 'compatibility',
    urgency: breaking.length === 0 ? settings.extraFieldUrgency : isBound ? settings.boundUrgency : settings.unboundUrgency,
    confidence: settings.confidence,
    target,
    title: `${code(name)} responses don't match the spec: ${lead?.title ?? 'drift'}.${more}${reads}`,
    evidence: [
      ...drifts.map((d) => ({ source: 'probe' as const, ref: d.ref, detail: d.detail })),
      ...tools.map((tool) => ({ source: 'config' as const, ref: 'api-bindings.yaml', detail: `${code(tool)} calls ${code(name)}` })),
    ],
    suggestion:
      breaking.length === 0
        ? `Add ${extras} to the spec. No tool needs to change.`
        : `Fix the spec or the API so they agree.${isBound ? ` Until then, make ${toolList} tolerate ${tolerate}.` : ''}${extras === '' ? '' : ` Also add ${extras} to the spec.`}`,
    related: [],
  };
}
