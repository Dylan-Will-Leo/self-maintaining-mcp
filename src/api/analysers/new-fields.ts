import { findingId } from '../../shared/index.js';
import type { RuleFinding } from '../finding.js';
import type { SpecAnalyser } from '../spec-analyser.js';
import type { FieldChange, OperationDelta } from '../spec-delta.js';

const NAME = 'new-fields';
const CONFIDENCE = 1;

type Widening = FieldChange & { readonly change: 'added' | 'enum-added' | 'enum-removed' };

const unescapePointer = (segment: string) => segment.replaceAll('~1', '/').replaceAll('~0', '~');

const fieldName = ({ location, change }: Widening) => {
  const segments = location.split('/');
  const index = change === 'added' ? segments.length - 1 : segments.lastIndexOf('enum') - 1;
  const segment = segments[index] === 'schema' ? segments[index - 1] : segments[index];
  return unescapePointer(segment ?? location);
};

// `computeSpecDelta` follows an added required field with a `required` change at the same location.
const isOptionalAdd = (change: FieldChange, all: readonly FieldChange[]) =>
  change.change === 'added' && !all.some((c) => c.change === 'required' && c.location === change.location);

const isField = (change: FieldChange) => change.location.includes('/parameters/') || change.location.includes('/schema/');

function widenings(delta: OperationDelta): readonly Widening[] {
  const request = [...delta.parameters, ...delta.requestBody];
  const fromRequest = request.filter((c): c is Widening => (isOptionalAdd(c, request) && isField(c)) || c.change === 'enum-added');
  const fromResponses = delta.responses.filter((c): c is Widening => (c.change === 'added' && isField(c)) || c.change === 'enum-removed');
  return [...fromRequest, ...fromResponses];
}

const enumValue = (change: Widening) => (change.change === 'enum-added' ? change.after : change.before) ?? '';

function detail(change: Widening): string {
  switch (change.change) {
    case 'added':
      return 'added';
    case 'enum-added':
      return `enum value ${enumValue(change)} added`;
    case 'enum-removed':
      return `enum value ${enumValue(change)} removed`;
  }
}

function phrase(change: Widening): string {
  const field = `\`${fieldName(change)}\``;
  switch (change.change) {
    case 'added':
      return `new ${field}`;
    case 'enum-added':
      return `${field} accepts ${enumValue(change)}`;
    case 'enum-removed':
      return `${field} no longer returns ${enumValue(change)}`;
  }
}

function suggestion(changes: readonly Widening[], tools: string): string {
  const exposable = [...new Set(changes.filter((c) => c.change !== 'enum-removed').map(phrase))];
  const dropped = changes.filter((c) => c.change === 'enum-removed');
  return [
    ...(exposable.length === 0 ? [] : [`Consider exposing ${exposable.join(', ')} in ${tools}.`]),
    ...dropped.map((c) => `Drop ${enumValue(c)} from the \`${fieldName(c)}\` enum and description in ${tools}.`),
  ].join(' ');
}

function toFinding(delta: OperationDelta, changes: readonly Widening[]): RuleFinding {
  const name = delta.operation.operationId ?? delta.operation.key;
  const target = { kind: 'operation', name } as const;
  const tools = delta.tools.map((tool) => `\`${tool}\``).join(', ');
  return {
    id: findingId(NAME, target),
    analyser: NAME,
    category: 'coverage',
    urgency: 'low',
    confidence: CONFIDENCE,
    target,
    title: `Operation \`${name}\` widened: ${[...new Set(changes.map(phrase))].join(', ')}.`,
    evidence: [
      ...changes.map((c) => ({ source: 'spec' as const, ref: c.location, detail: detail(c) })),
      ...delta.tools.map((tool) => ({ source: 'config' as const, ref: 'api-bindings.yaml', detail: `\`${tool}\` calls \`${name}\`` })),
    ],
    suggestion: suggestion(changes, tools),
    related: [],
  };
}

export function createNewFieldsAnalyser(): SpecAnalyser {
  return {
    name: NAME,
    category: 'coverage',
    appliesTo: () => true,
    analyse: (_ctx, delta) =>
      Promise.resolve(
        delta.matched.flatMap((d) => {
          const changes = widenings(d);
          return d.tools.length === 0 || changes.length === 0 ? [] : [toFinding(d, changes)];
        }),
      ),
  };
}
