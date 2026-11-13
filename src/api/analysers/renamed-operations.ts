import { findingId } from '../../shared/index.js';
import type { Operation } from '../api-spec.js';
import type { RuleFinding } from '../finding.js';
import { operationPointer } from '../raw-spec.js';
import type { SpecAnalyser } from '../spec-analyser.js';
import type { OperationDelta, SpecDelta } from '../spec-delta.js';

const NAME = 'renamed-operations';
const RENAME_CONFIDENCE = 1;

export type RenamedOperationsOptions = {
  readonly candidateConfidence?: number;
};

type RemovedOperation = SpecDelta['removed'][number];

export function createRenamedOperationsAnalyser({ candidateConfidence = 0.6 }: RenamedOperationsOptions = {}): SpecAnalyser {
  return {
    name: NAME,
    category: 'compatibility',
    appliesTo: () => true,
    analyse: (_ctx, delta) =>
      Promise.resolve([
        ...delta.matched.flatMap(renameFinding),
        ...delta.matched.flatMap(movedFinding),
        ...delta.removed.flatMap((removed) => candidateFinding(removed, delta.added.filter((added) => isMoved(removed, added)), candidateConfidence)),
      ]),
  };
}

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

function renameFinding(delta: OperationDelta): RuleFinding[] {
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
      confidence: RENAME_CONFIDENCE,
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

const displayed = (operation: Operation) => `${operation.method.toUpperCase()} ${operation.path}`;

// Only an operation matched by its unchanged `operationId` can change key, so a move and a rename never share a target.
function movedFinding(delta: OperationDelta): RuleFinding[] {
  const { previous, operation } = delta;
  if (previous.key === operation.key) return [];
  const name = nameOf(previous);
  const target = { kind: 'operation', name } as const;
  const isBound = delta.tools.length > 0;
  const [was, now] = [displayed(previous), displayed(operation)];
  const methodChanged = previous.method !== operation.method;
  const pathChanged = segmentsOf(previous).join('/') !== segmentsOf(operation).join('/');
  const change = !methodChanged ? 'moved' : pathChanged ? 'changed method and path' : 'changed method';
  return [
    {
      id: findingId(NAME, target),
      analyser: NAME,
      category: 'compatibility',
      urgency: isBound ? 'critical' : 'medium',
      confidence: RENAME_CONFIDENCE,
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
