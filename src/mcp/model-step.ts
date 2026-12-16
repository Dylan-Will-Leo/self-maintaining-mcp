import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { asData, errorReason, findingId, type ModelFinding, type ModelStepFailure, requestModelFindings, type TokenUsage, unlistedUrgency } from '../shared/index.js';
import type { AdaptContext } from './adapt-context.js';
import type { Analyser, ModelStep } from './analyser.js';
import type { Finding, RuleFinding } from './finding.js';
import { RULE_FINDINGS_KEY } from './prompts/shared.js';
import type { Signals } from './signals.js';

export type ModelStepOutcome = ({ readonly findings: readonly Finding[] } | { readonly failure: ModelStepFailure }) & { readonly usage: readonly (TokenUsage | undefined)[] };

export type ModelStepRun = {
  readonly analyser: Analyser;
  readonly step: ModelStep;
  readonly ctx: AdaptContext;
  readonly signals: Signals;
  readonly ruleFindings: readonly RuleFinding[];
};

export async function runModelStep(run: ModelStepRun, model: BaseChatModel, confidence: number): Promise<ModelStepOutcome> {
  const { analyser, step, ctx, signals, ruleFindings } = run;
  try {
    const targets = step.targets(ctx, signals);
    const messages = await step.prompt.template.formatMessages(promptInput(step.input(ctx, signals, ruleFindings), ruleFindings));
    const result = await requestModelFindings({ name: analyser.name, messages, check: (findings) => check(findings, targets, ctx) ?? unlistedUrgency(findings, step.prompt.urgencies) }, model);
    return 'failure' in result ? result : { findings: result.findings.map((f) => toFinding(analyser, step, f, confidence)), usage: result.usage };
  } catch (error) {
    return { failure: { reason: errorReason(error), attempts: 0 }, usage: [] };
  }
}

const promptInput = (input: Record<string, string>, ruleFindings: readonly RuleFinding[]): Record<string, string> => ({
  ...Object.fromEntries(Object.entries(input).map(([key, value]) => [key, asData(value)])),
  [RULE_FINDINGS_KEY]: asData(JSON.stringify(ruleFindings.map(({ target, urgency, title }) => ({ target, urgency, title })))),
});

function check(findings: readonly ModelFinding[], targets: ReadonlySet<string>, ctx: AdaptContext): string | undefined {
  for (const finding of findings) {
    if (!targets.has(finding.target)) return `target ${finding.target} is not one of the allowed targets`;
    const badRef = finding.evidence.find((e) => e.source === 'source' && !isSourceLine(e.ref, ctx));
    if (badRef !== undefined) return `source ref ${badRef.ref} is not a line in the source`;
  }
  return undefined;
}

function isSourceLine(ref: string, ctx: AdaptContext): boolean {
  const match = /^(.+):(\d+)$/.exec(ref);
  const [path, line] = match === null ? [ref, undefined] : [match[1], Number(match[2])];
  const file = ctx.source?.find((f) => f.path === path);
  if (file === undefined) return false;
  return line === undefined || (line >= 1 && line <= file.content.split('\n').length);
}

function toFinding(analyser: Analyser, step: ModelStep, finding: ModelFinding, confidence: number): Finding {
  const target = { kind: step.targetKind, name: finding.target };
  return {
    id: findingId(analyser.name, target, 'model'),
    analyser: analyser.name,
    category: analyser.category,
    method: 'model',
    urgency: finding.urgency,
    confidence,
    target,
    title: finding.title,
    evidence: step.evidenceDetail === undefined ? finding.evidence : finding.evidence.map((e) => ({ ...e, detail: step.evidenceDetail?.(e.detail) ?? e.detail })),
    suggestion: finding.suggestion,
    related: [],
  };
}
