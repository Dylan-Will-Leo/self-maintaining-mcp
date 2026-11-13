import { findingId } from '../../shared/index.js';
import type { RuleFinding } from '../finding.js';
import { operationPointer } from '../raw-spec.js';
import type { SpecAnalyser } from '../spec-analyser.js';
import type { FieldChange, OperationDelta } from '../spec-delta.js';

const NAME = 'breaking-responses';
const CONFIDENCE = 1;
// An added response enum value is breaking: MCP servers mirror response enums. `optional` is left out until the plan decides it.
const BREAKING = new Set<FieldChange['change']>(['removed', 'type-changed', 'enum-added']);
const COMPOSITION_KEYWORDS = new Set(['allOf', 'oneOf', 'anyOf']);

export function createBreakingResponsesAnalyser(): SpecAnalyser {
  return {
    name: NAME,
    category: 'compatibility',
    appliesTo: () => true,
    analyse: (_ctx, delta) => Promise.resolve(delta.matched.flatMap(toFindings)),
  };
}

const unescapePointer = (segment: string) => segment.replaceAll('~1', '/').replaceAll('~0', '~');

// A canonical JSON string reads better unquoted in prose.
const plain = (json: string | undefined): string => {
  if (json === undefined) return 'nothing';
  const value: unknown = JSON.parse(json);
  return typeof value === 'string' ? value : json;
};

// `orders[].customer` from `<status>/content/<media>/schema/properties/orders/items/properties/customer`.
function fieldPath(segments: readonly string[]): string {
  const parts: string[] = [];
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    if (segment === 'properties') parts.push(segments[++i] ?? '');
    else if (segment === 'items') parts.push(`${parts.pop() ?? ''}[]`);
    else if (segment !== undefined && COMPOSITION_KEYWORDS.has(segment)) i++;
  }
  return parts.join('.');
}

// What the change is to, relative to the operation's responses: a status, a media type, a field or the body itself.
type Subject = { readonly kind: 'status' | 'content' | 'field'; readonly label: string };

function subject(delta: OperationDelta, change: FieldChange): Subject {
  const prefix = [delta.operation, delta.previous].map((o) => `${operationPointer(o)}/responses/`).find((p) => change.location.startsWith(p)) ?? '';
  const segments = change.location.slice(prefix.length).split('/').map(unescapePointer);
  const [status = '', , mediaType, , ...schema] = segments;
  if (segments.length === 1) return { kind: 'status', label: `status \`${status}\`` };
  if (segments.length === 3) return { kind: 'content', label: `\`${mediaType ?? ''}\` content of status \`${status}\`` };
  const field = fieldPath(change.change === 'removed' ? schema : schema.slice(0, -1));
  return { kind: 'field', label: field === '' ? `the status \`${status}\` body` : `\`${field}\`` };
}

function describe(delta: OperationDelta, change: FieldChange): { readonly title: string; readonly action: string } {
  const { kind, label: what } = subject(delta, change);
  const name = delta.operation.operationId ?? delta.operation.key;
  if (change.change === 'enum-added')
    return { title: `\`${name}\` can return \`${plain(change.after)}\` in ${what}.`, action: `accept \`${plain(change.after)}\` in ${what}` };
  if (change.change === 'type-changed')
    return { title: `\`${name}\` returns ${what} as \`${plain(change.after)}\`, was \`${plain(change.before)}\`.`, action: `accept \`${plain(change.after)}\` for ${what}` };
  if (kind !== 'field')
    return { title: `\`${name}\` no longer returns ${what}.`, action: `stop expecting ${what}` };
  return { title: `\`${name}\` no longer returns ${what}.`, action: `stop reading ${what}` };
}

const evidenceDetail = (change: FieldChange): string =>
  change.change === 'removed' ? 'removed' : change.change === 'enum-added' ? `enum-added: ${change.after ?? ''}` : `${change.change}: ${change.before ?? ''} → ${change.after ?? ''}`;

function toFindings(delta: OperationDelta): RuleFinding[] {
  const changes = delta.responses.filter((c) => BREAKING.has(c.change));
  const [first] = changes;
  if (first === undefined) return [];
  const name = delta.operation.operationId ?? delta.operation.key;
  const target = { kind: 'operation', name } as const;
  const tools = delta.tools.map((tool) => `\`${tool}\``).join(', ');
  const isBound = delta.tools.length > 0;
  const more = changes.length > 1 ? ` ${String(changes.length - 1)} more breaking response ${changes.length === 2 ? 'change' : 'changes'}.` : '';
  const reads = isBound ? ` ${tools} ${delta.tools.length === 1 ? 'reads' : 'read'} it.` : ' No tool calls it.';
  const actions = changes.map((c) => describe(delta, c).action).join('; ');
  return [
    {
      id: findingId(NAME, target),
      analyser: NAME,
      category: 'compatibility',
      urgency: isBound ? 'critical' : 'medium',
      confidence: CONFIDENCE,
      target,
      title: `${describe(delta, first).title}${more}${reads}`,
      evidence: [
        ...changes.map((c) => ({ source: 'spec' as const, ref: c.location, detail: evidenceDetail(c) })),
        ...delta.tools.map((tool) => ({ source: 'config' as const, ref: 'api-bindings.yaml', detail: `\`${tool}\` calls \`${name}\`` })),
      ],
      suggestion: isBound ? `In ${tools}: ${actions}.` : `Nothing to change: no tool calls it. A future tool must ${actions}.`,
      related: [],
    },
  ];
}
