import { findingId } from '../../shared/index.js';
import type { Operation } from '../api-spec.js';
import type { RuleFinding } from '../finding.js';
import { operationPointer, rawOperation } from '../raw-spec.js';
import type { SpecAnalyser } from '../spec-analyser.js';
import type { SpecAnalyserSettings } from '../spec-settings.js';
import type { SpecContext } from '../spec-context.js';

const NAME = 'new-operations';

export function createNewOperationsAnalyser(settings: SpecAnalyserSettings<'new-operations'>): SpecAnalyser {
  return {
    name: NAME,
    category: 'coverage',
    appliesTo: () => true,
    analyse: (ctx, delta) => Promise.resolve(delta.added.map((operation) => toFinding(ctx, operation, settings.confidence))),
  };
}

function toFinding(ctx: SpecContext, operation: Operation, confidence: number): RuleFinding {
  const name = operation.operationId ?? operation.key;
  const target = { kind: 'operation', name } as const;
  const summary = rawOperation(ctx.after, operation)['summary'];
  const route = `${operation.method.toUpperCase()} ${operation.path}`;
  return {
    id: findingId(NAME, target),
    analyser: NAME,
    category: 'coverage',
    urgency: 'low',
    confidence,
    target,
    title: `Operation \`${name}\` was added. No tool calls it yet.`,
    evidence: [{ source: 'spec', ref: operationPointer(operation), detail: typeof summary === 'string' ? `${route}: ${summary}` : route }],
    suggestion: `Consider a tool for \`${name}\`, or extend an existing tool to call it.`,
    related: [],
  };
}
