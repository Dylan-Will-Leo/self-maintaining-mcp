import { findingId } from '../../shared/index.js';
import type { Operation } from '../api-spec.js';
import type { RuleFinding } from '../finding.js';
import type { TrafficSignal } from '../observation-signals.js';
import { summariseOperation } from '../operation-summary.js';
import { UNDOCUMENTED_OPERATIONS_PROMPT } from '../prompts/undocumented-operations.js';
import type { SpecAnalyser, SpecModelStep } from '../spec-analyser.js';
import type { SpecAnalyserSettings } from '../spec-settings.js';

const NAME = 'undocumented-operations';

type Settings = SpecAnalyserSettings<'undocumented-operations'>;

const code = (text: string) => `\`${text}\``;

const targetName = (t: TrafficSignal) => `${t.method.toUpperCase()} ${t.path}`;

const succeeded = (t: TrafficSignal) => Object.keys(t.statuses).some((status) => status.startsWith('2'));

// Only 4xx is clients guessing at a path, not an endpoint.
const undocumented = (traffic: readonly TrafficSignal[], minCalls: number) =>
  traffic.filter((t) => t.operation === undefined && t.count >= minCalls && succeeded(t));

export function createUndocumentedOperationsAnalyser(settings: Settings): SpecAnalyser {
  return {
    name: NAME,
    category: 'coverage',
    appliesTo: () => true,
    analyse: (_ctx, _delta, signals) => Promise.resolve(undocumented(signals.traffic, settings.minCalls).map((t) => toFinding(t, settings.confidence))),
    modelStep: MODEL_STEP,
  };
}

const nameOf = (operation: Operation) => operation.operationId ?? operation.key;

const firstSegment = (path: string) => path.split('/')[1] ?? '';

const MODEL_STEP: SpecModelStep = {
  prompt: UNDOCUMENTED_OPERATIONS_PROMPT,
  input: (ctx, _delta, ruleFindings, signals) => {
    const names = new Set(ruleFindings.map((f) => f.target.name));
    const paths = signals.traffic.filter((t) => t.operation === undefined && names.has(targetName(t)));
    const segments = new Set(paths.map((t) => firstSegment(t.path)));
    return {
      undocumented: JSON.stringify(paths.map((t) => ({ target: targetName(t), method: t.method, path: t.path, count: t.count, statuses: t.statuses }))),
      neighbours: JSON.stringify(
        ctx.after.operations
          .filter((operation) => segments.has(firstSegment(operation.path)))
          .map((operation) => ({ target: nameOf(operation), method: operation.method, path: operation.path, ...summariseOperation(ctx.after, operation) })),
      ),
      tools: JSON.stringify(
        ctx.tools.map(({ name, description }) => ({
          name,
          ...(description === undefined ? {} : { description }),
          operations: ctx.bindings.bindings.find((b) => b.tool === name)?.operations ?? [],
        })),
      ),
    };
  },
  targets: (_ctx, _delta, ruleFindings) => new Set(ruleFindings.map((f) => f.target.name)),
  // No spec documents these paths: the rule findings' targets are the only names allowed.
  target: (name) => ({ kind: 'operation', name }),
};

function toFinding(t: TrafficSignal, confidence: number): RuleFinding {
  const name = targetName(t);
  const target = { kind: 'operation', name } as const;
  const statuses = Object.entries(t.statuses)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([status, count]) => `${status}: ${String(count)}`)
    .join(', ');
  return {
    id: findingId(NAME, target),
    analyser: NAME,
    category: 'coverage',
    urgency: 'low',
    confidence,
    target,
    title: `${code(name)} answered ${String(t.count)} calls in the gateway logs, but no operation in the spec matches it.`,
    evidence: [{ source: 'traffic', ref: `gateway-logs ${name}`, detail: `${String(t.count)} calls (${statuses}), first ${t.firstSeen}, last ${t.lastSeen}` }],
    suggestion: `Ask the API's owner to document ${code(name)}. Don't call it from a tool until the spec does.`,
    related: [],
  };
}
