import { findingId } from '../../shared/index.js';
import type { RuleFinding } from '../finding.js';
import { operationPointer } from '../raw-spec.js';
import type { SpecAnalyser } from '../spec-analyser.js';
import type { SpecAnalyserSettings } from '../spec-settings.js';
import type { SpecDelta } from '../spec-delta.js';

const NAME = 'removed-operations';

type RemovedOperation = SpecDelta['removed'][number];

export function createRemovedOperationsAnalyser(settings: SpecAnalyserSettings<'removed-operations'>): SpecAnalyser {
  return {
    name: NAME,
    category: 'compatibility',
    appliesTo: () => true,
    analyse: (_ctx, delta) => Promise.resolve(delta.removed.map((operation) => toFinding(operation, settings.confidence))),
  };
}

function toFinding(operation: RemovedOperation, confidence: number): RuleFinding {
  const name = operation.operationId ?? operation.key;
  const target = { kind: 'operation', name } as const;
  const tools = operation.tools.map((tool) => `\`${tool}\``).join(', ');
  const isBound = operation.tools.length > 0;
  return {
    id: findingId(NAME, target),
    analyser: NAME,
    category: 'compatibility',
    urgency: isBound ? 'critical' : 'medium',
    confidence,
    target,
    title: isBound ? `Operation \`${name}\` was removed. ${tools} ${operation.tools.length === 1 ? 'calls' : 'call'} it.` : `Operation \`${name}\` was removed. No tool calls it.`,
    evidence: [
      { source: 'spec', ref: operationPointer(operation), detail: 'removed' },
      ...operation.tools.map((tool) => ({ source: 'config' as const, ref: 'api-bindings.yaml', detail: `\`${tool}\` calls \`${name}\`` })),
    ],
    suggestion: isBound ? `Remove or rework ${tools}: every call fails now.` : 'Nothing to change: no tool calls it.',
    related: [],
  };
}
