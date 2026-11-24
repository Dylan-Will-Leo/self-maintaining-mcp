import { findingId } from '../../shared/index.js';
import { isRecord } from '../canonical-json.js';
import type { RuleFinding } from '../finding.js';
import type { SpecAnalyser } from '../spec-analyser.js';
import type { SpecAnalyserSettings } from '../spec-settings.js';
import type { FieldChange, OperationDelta } from '../spec-delta.js';

const NAME = 'breaking-requests';

type Breaking = {
  readonly location: string;
  readonly kind: 'removed' | 'added-required' | 'required' | 'type-changed' | 'enum-removed';
  readonly before?: string;
  readonly after?: string;
};

type Field = { readonly label: string; readonly name: string; readonly isBody: boolean };

type Wording = {
  readonly detail: (change: Breaking) => string;
  readonly whatChanged: (change: Breaking, field: Field) => string;
  readonly whatToolsDo: (tools: string, isPlural: boolean) => string;
  readonly suggestion: (change: Breaking, field: Field, tools: string) => string;
};

const code = (value: string | undefined) => `\`${value ?? ''}\``;
const sendOrSends = (isPlural: boolean) => (isPlural ? 'send' : 'sends');

const NOW_REQUIRED: Omit<Wording, 'detail'> = {
  whatChanged: (_change, field) => `${field.label} is now required.`,
  whatToolsDo: (tools, isPlural) => `${tools} ${isPlural ? "don't" : "doesn't"} send it.`,
  suggestion: (_change, field, tools) => (field.isBody ? `Make ${tools} always send a request body.` : `Add a required ${code(field.name)} parameter to ${tools} and pass it through.`),
};

const WORDING: Readonly<Record<Breaking['kind'], Wording>> = {
  removed: {
    detail: () => 'removed',
    whatChanged: (_change, field) => `${field.label} was removed.`,
    whatToolsDo: (tools, isPlural) => `${tools} still ${sendOrSends(isPlural)} it.`,
    suggestion: (_change, field, tools) => `Stop sending ${code(field.name)} from ${tools}.`,
  },
  'added-required': { ...NOW_REQUIRED, detail: () => 'added, required' },
  required: { ...NOW_REQUIRED, detail: () => 'now required' },
  'type-changed': {
    detail: (change) => `type ${code(change.before)} → ${code(change.after)}`,
    whatChanged: (change, field) => `${field.label} changed type from ${code(change.before)} to ${code(change.after)}.`,
    whatToolsDo: (tools, isPlural) => `${tools} ${sendOrSends(isPlural)} the old type.`,
    suggestion: (change, field, tools) => `Change ${code(field.name)} in ${tools} to send ${code(change.after)}.`,
  },
  'enum-removed': {
    detail: (change) => `enum value ${code(change.before)} removed`,
    whatChanged: (change, field) => `${field.label} no longer accepts ${code(change.before)}.`,
    whatToolsDo: (tools) => `${tools} may still send it.`,
    suggestion: (change, field, tools) => `Drop ${code(change.before)} from ${code(field.name)} in ${tools}.`,
  },
};

export function createBreakingRequestsAnalyser(settings: SpecAnalyserSettings<'breaking-requests'>): SpecAnalyser {
  return {
    name: NAME,
    category: 'compatibility',
    appliesTo: () => true,
    analyse: (_ctx, delta) =>
      Promise.resolve(
        delta.matched.flatMap((operation) => {
          const [first, ...rest] = breakingChanges([...operation.parameters, ...operation.requestBody]);
          return first === undefined ? [] : [toFinding(operation, first, rest, settings.confidence)];
        }),
      ),
  };
}

const isRequiredBody = (change: FieldChange) => {
  if (!change.location.endsWith('/requestBody') || change.after === undefined) return false;
  const body: unknown = JSON.parse(change.after);
  return isRecord(body) && body['required'] === true;
};

// An added required field also shows up as a `required` change at the same location: the two become one entry.
function breakingChanges(changes: readonly FieldChange[]): Breaking[] {
  const requiredAt = new Set(changes.filter((c) => c.change === 'required').map((c) => c.location));
  const addedRequired = new Set(changes.filter((c) => c.change === 'added' && (requiredAt.has(c.location) || isRequiredBody(c))).map((c) => c.location));
  return changes.flatMap((c): Breaking[] => {
    switch (c.change) {
      case 'added':
        return addedRequired.has(c.location) ? [{ location: c.location, kind: 'added-required' }] : [];
      case 'required':
        return addedRequired.has(c.location) ? [] : [{ location: c.location, kind: 'required' }];
      case 'removed':
      case 'type-changed':
      case 'enum-removed':
        return [{ ...c, kind: c.change }];
      default:
        return [];
    }
  });
}

const unescape = (segment: string) => segment.replaceAll('~1', '/').replaceAll('~0', '~');
const capitalise = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

// Names the field a location points at, such as body field `refund.reason` or query parameter `status`.
function fieldAt(location: string): Field {
  const parameter = /\/parameters\/([^/]+)\/([^/]+)(.*)$/.exec(location);
  const body = /\/requestBody(.*)$/.exec(location);
  const segments = (parameter?.[3] ?? body?.[1] ?? '').split('/').slice(1).map(unescape);
  const path = segments.flatMap((segment, i) => (segments[i - 1] === 'properties' ? [segment] : segment === 'items' ? ['[]'] : []));
  const names = path.filter((p) => p !== '[]');
  const dotted = path.join('.').replaceAll('.[]', '[]');
  if (parameter !== null) {
    const name = unescape(parameter[2] ?? '');
    return { label: `${capitalise(parameter[1] ?? '')} parameter \`${path.length === 0 ? name : `${name}.${dotted}`}\``, name: names.at(-1) ?? name, isBody: false };
  }
  if (path.length > 0) return { label: `Body field \`${dotted}\``, name: names.at(-1) ?? dotted, isBody: false };
  if (segments[0] === 'content' && segments.length === 2) return { label: `Body media type \`${segments[1] ?? ''}\``, name: segments[1] ?? '', isBody: false };
  return { label: 'Request body', name: 'request body', isBody: true };
}

function toFinding(operation: OperationDelta, first: Breaking, rest: readonly Breaking[], confidence: number): RuleFinding {
  const name = operation.operation.operationId ?? operation.operation.key;
  const target = { kind: 'operation', name } as const;
  const tools = operation.tools.map((tool) => `\`${tool}\``).join(', ');
  const isBound = operation.tools.length > 0;
  const field = fieldAt(first.location);
  const wording = WORDING[first.kind];
  return {
    id: findingId(NAME, target),
    analyser: NAME,
    category: 'compatibility',
    urgency: isBound ? 'critical' : 'medium',
    confidence,
    target,
    title: `${wording.whatChanged(first, field)} ${isBound ? wording.whatToolsDo(tools, operation.tools.length > 1) : 'No tool calls it.'}`,
    evidence: [
      ...[first, ...rest].map((change) => ({ source: 'spec' as const, ref: change.location, detail: WORDING[change.kind].detail(change) })),
      ...operation.tools.map((tool) => ({ source: 'config' as const, ref: 'api-bindings.yaml', detail: `\`${tool}\` calls \`${name}\`` })),
    ],
    suggestion: isBound ? wording.suggestion(first, field, tools) : 'Nothing to change: no tool calls it.',
    related: [],
  };
}
