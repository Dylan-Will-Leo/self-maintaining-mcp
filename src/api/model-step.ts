import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { asData, errorReason, findingId, type ModelFinding, type ModelStepFailure, RULE_FINDINGS_KEY, requestModelFindings, type Urgency } from '../shared/index.js';
import { findOperation } from './api-spec.js';
import type { Finding, RuleFinding } from './finding.js';
import type { ObservationSignals } from './observation-signals.js';
import type { SpecAnalyser, SpecModelStep, Target } from './spec-analyser.js';
import type { SpecContext } from './spec-context.js';
import type { SpecDelta } from './spec-delta.js';

export type SpecModelStepOutcome = { readonly findings: readonly Finding[] } | { readonly failure: ModelStepFailure };

export type SpecModelStepRun = {
  readonly analyser: SpecAnalyser;
  readonly step: SpecModelStep;
  readonly ctx: SpecContext;
  readonly delta: SpecDelta;
  readonly signals: ObservationSignals;
  readonly ruleFindings: readonly RuleFinding[];
};

export async function runSpecModelStep(run: SpecModelStepRun, model: BaseChatModel, confidence: number): Promise<SpecModelStepOutcome> {
  const { analyser, step, ctx, delta, signals, ruleFindings } = run;
  try {
    const targets = step.targets(ctx, delta, ruleFindings);
    if (targets.size === 0) return { findings: [] };
    const messages = await step.prompt.template.formatMessages(promptInput(step.input(ctx, delta, ruleFindings, signals), ruleFindings));
    const targetOf = (name: string): Target | undefined => (targets.has(name) ? (step.target ?? documentedOperation)(name, ctx) : undefined);
    const result = await requestModelFindings({ name: analyser.name, messages, check: (findings) => check(findings, targetOf, step.prompt.urgencies) }, model);
    return 'failure' in result ? result : { findings: result.findings.map((f) => toFinding(analyser, f, targetOf(f.target), confidence)) };
  } catch (error) {
    return { failure: { reason: errorReason(error), attempts: 0 } };
  }
}

const promptInput = (input: Record<string, string>, ruleFindings: readonly RuleFinding[]): Record<string, string> => ({
  ...Object.fromEntries(Object.entries(input).map(([key, value]) => [key, asData(value)])),
  [RULE_FINDINGS_KEY]: asData(JSON.stringify(ruleFindings.map(({ target, urgency, title }) => ({ target, urgency, title })))),
});

const documentedOperation = (name: string, ctx: SpecContext): Target | undefined =>
  (findOperation(ctx.before, name) ?? findOperation(ctx.after, name)) === undefined ? undefined : { kind: 'operation', name };

// A target must be allowed by the step and resolve, by default to an operation in either spec, so no step can let an invented one through.
function check(findings: readonly ModelFinding[], targetOf: (name: string) => Target | undefined, urgencies: readonly Urgency[]): string | undefined {
  const invented = findings.find((f) => targetOf(f.target) === undefined);
  if (invented !== undefined) return `target ${invented.target} is not one of the allowed targets`;
  const raised = findings.find((f) => !urgencies.includes(f.urgency));
  return raised === undefined ? undefined : `urgency ${raised.urgency} is not one of the allowed urgencies`;
}

const toFinding = (analyser: SpecAnalyser, finding: ModelFinding, resolved: Target | undefined, confidence: number): Finding => {
  const target = resolved ?? { kind: 'operation', name: finding.target };
  return {
    id: findingId(analyser.name, target, 'model'),
    analyser: analyser.name,
    category: analyser.category,
    method: 'model',
    urgency: finding.urgency,
    confidence,
    target,
    title: finding.title,
    evidence: finding.evidence,
    suggestion: finding.suggestion,
    related: [],
  };
};
