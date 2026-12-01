import { findingId } from '../../shared/index.js';
import type { Operation } from '../api-spec.js';
import type { RuleFinding } from '../finding.js';
import { summariseOperation } from '../operation-summary.js';
import { NEW_OPERATIONS_PROMPT } from '../prompts/new-operations.js';
import { operationPointer, rawOperation } from '../raw-spec.js';
import type { SpecAnalyser, SpecModelStep } from '../spec-analyser.js';
import type { SpecDelta } from '../spec-delta.js';
import type { SpecAnalyserSettings } from '../spec-settings.js';
import type { SpecContext } from '../spec-context.js';

const NAME = 'new-operations';

export function createNewOperationsAnalyser(settings: SpecAnalyserSettings<'new-operations'>): SpecAnalyser {
  return {
    name: NAME,
    category: 'coverage',
    appliesTo: () => true,
    analyse: (ctx, delta) => Promise.resolve(delta.added.map((operation) => toFinding(ctx, operation, settings.confidence))),
    modelStep: MODEL_STEP,
  };
}

const nameOf = (operation: Operation) => operation.operationId ?? operation.key;

const reportedAdditions = (delta: SpecDelta, ruleFindings: readonly RuleFinding[]) => {
  const reported = new Set(ruleFindings.map((f) => f.target.name));
  return delta.added.filter((operation) => reported.has(nameOf(operation)));
};

const toolsInput = (ctx: SpecContext) =>
  ctx.tools.map(({ name, description }) => ({
    name,
    ...(description === undefined ? {} : { description }),
    operations: ctx.bindings.bindings.find((b) => b.tool === name)?.operations ?? [],
  }));

const MODEL_STEP: SpecModelStep = {
  prompt: NEW_OPERATIONS_PROMPT,
  input: (ctx, delta, ruleFindings) => ({
    added: JSON.stringify(
      reportedAdditions(delta, ruleFindings).map((operation) => ({
        target: nameOf(operation),
        method: operation.method,
        path: operation.path,
        ...summariseOperation(ctx.after, operation),
      })),
    ),
    tools: JSON.stringify(toolsInput(ctx)),
  }),
  targets: (_ctx, delta, ruleFindings) => new Set(reportedAdditions(delta, ruleFindings).map(nameOf)),
};

function toFinding(ctx: SpecContext, operation: Operation, confidence: number): RuleFinding {
  const name = nameOf(operation);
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
