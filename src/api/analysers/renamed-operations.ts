import { findingId } from '../../shared/index.js';
import type { Operation } from '../api-spec.js';
import type { RuleFinding } from '../finding.js';
import { summariseOperation } from '../operation-summary.js';
import { RENAMED_OPERATIONS_PROMPT } from '../prompts/renamed-operations.js';
import { operationPointer } from '../raw-spec.js';
import type { SpecAnalyser, SpecModelStep } from '../spec-analyser.js';
import type { SpecContext } from '../spec-context.js';
import type { SpecAnalyserSettings } from '../spec-settings.js';
import type { OperationDelta, SpecDelta } from '../spec-delta.js';

const NAME = 'renamed-operations';

type RemovedOperation = SpecDelta['removed'][number];

export function createRenamedOperationsAnalyser(settings: SpecAnalyserSettings<'renamed-operations'>): SpecAnalyser {
  return {
    name: NAME,
    category: 'compatibility',
    appliesTo: () => true,
    analyse: (_ctx, delta) =>
      Promise.resolve([
        ...delta.matched.flatMap((d) => renameFinding(d, settings.confidence)),
        ...delta.matched.flatMap((d) => movedFinding(d, settings.confidence)),
        ...delta.removed.flatMap((removed) => candidateFinding(removed, candidatesFor(removed, delta), settings.candidateConfidence)),
      ]),
    modelStep: MODEL_STEP,
  };
}

// One old operation and what the rules paired it with: its rename or move, or its candidates.
type Pairing = { readonly target: string; readonly tools: readonly string[]; readonly was: Operation; readonly now: readonly Operation[] };

const isRenamedOrMoved = ({ previous, operation }: OperationDelta) =>
  (previous.operationId !== undefined && previous.operationId !== operation.operationId) || previous.key !== operation.key;

const candidatesFor = (removed: Operation, delta: SpecDelta) => delta.added.filter((added) => isMoved(removed, added));

const pairingsOf = (delta: SpecDelta): readonly Pairing[] => [
  ...delta.matched.filter(isRenamedOrMoved).map((d) => ({ target: nameOf(d.previous), tools: d.tools, was: d.previous, now: [d.operation] })),
  ...delta.removed.flatMap((removed) => {
    const now = candidatesFor(removed, delta);
    return now.length === 0 ? [] : [{ target: nameOf(removed), tools: removed.tools, was: removed, now }];
  }),
];

// The model may only confirm a pairing the rules reported, so a rule finding is what makes a pairing a target.
const pairingsToCheck = (delta: SpecDelta, ruleFindings: readonly RuleFinding[]) => {
  const reported = new Set(ruleFindings.map((f) => f.target.name));
  return pairingsOf(delta).filter((p) => reported.has(p.target));
};

const pairingInput = (ctx: SpecContext, { target, tools, was, now }: Pairing) => ({
  target,
  tools,
  was: summariseOperation(ctx.before, was),
  now: now.map((operation) => summariseOperation(ctx.after, operation)),
});

const MODEL_STEP: SpecModelStep = {
  prompt: RENAMED_OPERATIONS_PROMPT,
  input: (ctx, delta, ruleFindings) => ({ pairings: JSON.stringify(pairingsToCheck(delta, ruleFindings).map((p) => pairingInput(ctx, p))) }),
  targets: (_ctx, delta, ruleFindings) => new Set(pairingsToCheck(delta, ruleFindings).map((p) => p.target)),
};

const nameOf = (operation: Operation) => operation.operationId ?? operation.key;
const quoted = (tools: readonly string[]) => tools.map((tool) => `\`${tool}\``).join(', ');
const calls = (tools: readonly string[]) => (tools.length === 1 ? 'calls' : 'call');

const bindingEvidence = (tools: readonly string[], name: string) =>
  tools.map((tool) => ({ source: 'config' as const, ref: 'api-bindings.yaml', detail: `\`${tool}\` calls \`${name}\`` }));

// Operation keys already empty path parameters, so `{orderId}` and `{id}` compare equal.
const segmentsOf = (operation: Operation) => operation.key.slice(operation.key.indexOf(' ') + 1).split('/');

function isMoved(removed: Operation, added: Operation): boolean {
  if (removed.method !== added.method) return false;
  const [was, now] = [segmentsOf(removed), segmentsOf(added)];
  if (was.length !== now.length) return false;
  const differing = was.flatMap((segment, i) => (segment === now[i] ? [] : [[segment, now[i]] as const]));
  return differing.length === 1 && differing.every(([a, b]) => a !== '{}' && b !== '{}');
}

function renameFinding(delta: OperationDelta, confidence: number): RuleFinding[] {
  const [was, now] = [delta.previous.operationId, delta.operation.operationId];
  if (was === undefined || was === now) return [];
  const target = { kind: 'operation', name: was } as const;
  const renamedTo = now === undefined ? 'lost its `operationId`' : `was renamed \`${now}\``;
  const isBound = delta.tools.length > 0;
  const newName = now ?? delta.operation.key;
  return [
    {
      id: findingId(NAME, target),
      analyser: NAME,
      category: 'compatibility',
      urgency: isBound ? 'critical' : 'medium',
      confidence,
      target,
      title: `Operation \`${was}\` ${renamedTo}. ${isBound ? `${quoted(delta.tools)} ${calls(delta.tools)} it by its old id.` : 'No tool calls it.'}`,
      evidence: [
        { source: 'spec', ref: `${operationPointer(delta.operation)}/operationId`, detail: `${JSON.stringify(was)} → ${now === undefined ? 'none' : JSON.stringify(now)}` },
        ...bindingEvidence(delta.tools, was),
      ],
      suggestion: `In api-bindings.yaml and any client code, change \`${was}\` to \`${newName}\`.`,
      related: [],
    },
  ];
}

const methodAndPath = (operation: Operation) => `${operation.method.toUpperCase()} ${operation.path}`;

// A key changes only on an `operationId` match, so a move never shares a target with a rename.
function movedFinding(delta: OperationDelta, confidence: number): RuleFinding[] {
  const { previous, operation } = delta;
  if (previous.key === operation.key) return [];
  const name = nameOf(previous);
  const target = { kind: 'operation', name } as const;
  const isBound = delta.tools.length > 0;
  const [was, now] = [methodAndPath(previous), methodAndPath(operation)];
  const pathChanged = segmentsOf(previous).join('/') !== segmentsOf(operation).join('/');
  const change = previous.method === operation.method ? 'moved' : pathChanged ? 'changed method and path' : 'changed method';
  return [
    {
      id: findingId(NAME, target),
      analyser: NAME,
      category: 'compatibility',
      urgency: isBound ? 'critical' : 'medium',
      confidence,
      target,
      title: `Operation \`${name}\` ${change} from \`${was}\` to \`${now}\`. ${isBound ? `${quoted(delta.tools)} ${calls(delta.tools)} the old one.` : 'No tool calls it.'}`,
      evidence: [{ source: 'spec', ref: operationPointer(operation), detail: `${JSON.stringify(was)} → ${JSON.stringify(now)}` }, ...bindingEvidence(delta.tools, name)],
      suggestion: isBound
        ? `Point ${quoted(delta.tools)} at \`${now}\`: every call to \`${was}\` fails now.`
        : `Change any client code that calls \`${was}\` to call \`${now}\`.`,
      related: [],
    },
  ];
}

function candidateFinding(removed: RemovedOperation, candidates: readonly Operation[], confidence: number): RuleFinding[] {
  if (candidates.length === 0) return [];
  const name = nameOf(removed);
  const target = { kind: 'operation', name } as const;
  const isBound = removed.tools.length > 0;
  const moves = candidates.map((c) => `\`${c.key}\``).join(' or ');
  return [
    {
      id: findingId(NAME, target),
      analyser: NAME,
      category: 'compatibility',
      urgency: isBound ? 'critical' : 'medium',
      confidence,
      target,
      title: `Operation \`${name}\` may have moved to ${moves}.${isBound ? ` ${quoted(removed.tools)} ${calls(removed.tools)} it.` : ''}`,
      evidence: [
        { source: 'spec', ref: operationPointer(removed), detail: 'removed' },
        ...candidates.map((c) => ({ source: 'spec' as const, ref: operationPointer(c), detail: c.operationId === undefined ? 'added' : `added as \`${c.operationId}\`` })),
        ...bindingEvidence(removed.tools, name),
      ],
      suggestion: isBound
        ? `Check whether ${moves} is the same operation before removing ${quoted(removed.tools)}. If it is, repoint them in api-bindings.yaml.`
        : `Check whether ${moves} is the same operation before removing anything that names \`${name}\`.`,
      related: [],
    },
  ];
}
