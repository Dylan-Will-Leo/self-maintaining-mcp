import { findingId } from '../../shared/index.js';
import type { RuleFinding } from '../finding.js';
import { NEW_FIELDS_PROMPT } from '../prompts/new-fields.js';
import type { SpecAnalyser, SpecModelStep } from '../spec-analyser.js';
import type { SpecContext } from '../spec-context.js';
import type { SpecAnalyserSettings } from '../spec-settings.js';
import type { FieldChange, OperationDelta, SpecDelta } from '../spec-delta.js';
import { fieldPath, responseSegments, unescapePointer } from './response-field.js';

const NAME = 'new-fields';

type Change = FieldChange & { readonly change: 'added' | 'enum-added' | 'enum-removed' };
type Widening = Change & { readonly field: string };

const lastSegmentName = ({ location, change }: Change) => {
  const segments = location.split('/');
  const index = change === 'added' ? segments.length - 1 : segments.lastIndexOf('enum') - 1;
  const segment = segments[index] === 'schema' ? segments[index - 1] : segments[index];
  return unescapePointer(segment ?? location);
};

// Response segments are `[status, 'content', media, 'schema', ...schema]`.
const fieldName = (delta: OperationDelta, change: Change) => {
  const schema = responseSegments(delta, change.location)?.slice(4);
  const path = schema === undefined ? '' : fieldPath(change.change === 'added' ? schema : schema.slice(0, -1));
  return path === '' ? lastSegmentName(change) : path;
};

// `computeSpecDelta` follows an added required field with a `required` change at the same location.
const isOptionalAdd = (change: FieldChange, all: readonly FieldChange[]) =>
  change.change === 'added' && !all.some((c) => c.change === 'required' && c.location === change.location);

const isField = (change: FieldChange) => change.location.includes('/parameters/') || change.location.includes('/schema/');

function widenings(delta: OperationDelta): readonly Widening[] {
  const request = [...delta.parameters, ...delta.requestBody];
  const fromRequest = request.filter((c): c is Change => (isOptionalAdd(c, request) && isField(c)) || c.change === 'enum-added');
  const fromResponses = delta.responses.filter((c): c is Change => (c.change === 'added' && isField(c)) || c.change === 'enum-removed');
  return [...fromRequest, ...fromResponses].map((c) => ({ ...c, field: fieldName(delta, c) }));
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
  const field = `\`${change.field}\``;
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
    ...dropped.map((c) => `Drop ${enumValue(c)} from the \`${c.field}\` enum and description in ${tools}.`),
  ].join(' ');
}

const nameOf = (delta: OperationDelta) => delta.operation.operationId ?? delta.operation.key;

function toFinding(delta: OperationDelta, changes: readonly Widening[], confidence: number): RuleFinding {
  const name = nameOf(delta);
  const target = { kind: 'operation', name } as const;
  const tools = delta.tools.map((tool) => `\`${tool}\``).join(', ');
  return {
    id: findingId(NAME, target),
    analyser: NAME,
    category: 'coverage',
    urgency: 'low',
    confidence,
    target,
    title: `Operation \`${name}\` changed: ${[...new Set(changes.map(phrase))].join(', ')}.`,
    evidence: [
      ...changes.map((c) => ({ source: 'spec' as const, ref: c.location, detail: detail(c) })),
      ...delta.tools.map((tool) => ({ source: 'config' as const, ref: 'api-bindings.yaml', detail: `\`${tool}\` calls \`${name}\`` })),
    ],
    suggestion: suggestion(changes, tools),
    related: [],
  };
}

export function createNewFieldsAnalyser(settings: SpecAnalyserSettings<'new-fields'>): SpecAnalyser {
  return {
    name: NAME,
    category: 'coverage',
    appliesTo: () => true,
    analyse: (_ctx, delta) =>
      Promise.resolve(
        delta.matched.flatMap((d) => {
          const changes = widenings(d);
          return d.tools.length === 0 || changes.length === 0 ? [] : [toFinding(d, changes, settings.confidence)];
        }),
      ),
    modelStep: MODEL_STEP,
  };
}

const reportedDeltas = (delta: SpecDelta, ruleFindings: readonly RuleFinding[]) => {
  const reported = new Set(ruleFindings.map((f) => f.target.name));
  return delta.matched.filter((d) => reported.has(nameOf(d)));
};

const fieldInput = (change: Widening) => ({
  field: change.field,
  change: change.change,
  ref: change.location,
  ...(change.change === 'added' ? {} : { value: enumValue(change) }),
});

function toolsInput(ctx: SpecContext, deltas: readonly OperationDelta[]) {
  const bound = new Set(deltas.flatMap((d) => d.tools));
  return ctx.tools
    .filter((tool) => bound.has(tool.name))
    .map(({ name, description, inputSchema }) => ({ name, ...(description === undefined ? {} : { description }), ...(inputSchema === undefined ? {} : { inputSchema }) }));
}

const MODEL_STEP: SpecModelStep = {
  prompt: NEW_FIELDS_PROMPT,
  input: (ctx, delta, ruleFindings) => {
    const deltas = reportedDeltas(delta, ruleFindings);
    return {
      fields: JSON.stringify(deltas.map((d) => ({ target: nameOf(d), tools: d.tools, fields: widenings(d).map(fieldInput) }))),
      tools: JSON.stringify(toolsInput(ctx, deltas)),
    };
  },
  targets: (_ctx, delta, ruleFindings) => new Set(reportedDeltas(delta, ruleFindings).map(nameOf)),
};
