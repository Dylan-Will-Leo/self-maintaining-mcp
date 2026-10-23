import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { z } from 'zod';
import type { AdaptContext } from './adapt-context.js';
import type { AdaptReport, Failure } from './adapt-report.js';
import type { Analyser, AnalyserDeps } from './analyser.js';
import { canonicalJson } from './canonical-json.js';
import type { Clock } from './clock.js';
import { type Finding, type RuleFinding, RuleFindingSchema, type Urgency } from './finding.js';
import { createDeadLetter, type DeadLetterSink } from './dead-letter.js';
import { errorReason } from './error-reason.js';
import { InvalidAdaptInput } from './invalid-adapt-input.js';
import { type ModelStepFailure, runModelStep } from './model-step.js';
import { computeSignals, type Signals } from './signals.js';

export type RunAdaptDeps = {
  readonly analysers: readonly Analyser[];
  readonly clock: Clock;
  readonly model: BaseChatModel;
  readonly deadLetters: DeadLetterSink;
};

type AnalyserOutcome = {
  readonly analyser: Analyser;
  readonly findings: readonly Finding[];
  readonly notApplicable?: true;
  readonly rulesFailure?: string;
  readonly modelFailure?: ModelStepFailure & { readonly promptVersion: number };
};
type RulesOutcome = { readonly findings: readonly RuleFinding[] } | { readonly failure: string };

const URGENCY_RANK: Readonly<Record<Urgency, number>> = { critical: 0, high: 1, medium: 2, low: 3 };

export async function runAdapt(ctx: AdaptContext, deps: RunAdaptDeps): Promise<AdaptReport> {
  const from = Date.parse(ctx.window.from);
  const to = Date.parse(ctx.window.to);
  if (!(from < to)) {
    throw new InvalidAdaptInput('window', `from ${ctx.window.from} must be before to ${ctx.window.to}`);
  }
  const events = ctx.events.filter((e) => {
    const ts = Date.parse(e.ts);
    return ts >= from && ts <= to;
  });
  const generatedAt = deps.clock().toISOString();
  const inWindow: AdaptContext = { ...ctx, events };
  const signals = computeSignals(events);
  const analyserDeps: AnalyserDeps = { clock: deps.clock, model: deps.model };

  const outcomes = await Promise.all(
    deps.analysers.map((analyser) =>
      runAnalyser(analyser, contextFor(analyser, inWindow), signals, analyserDeps).catch(
        (error: unknown): AnalyserOutcome => ({ analyser, findings: [], rulesFailure: errorReason(error) }),
      ),
    ),
  );

  const failed: Failure[] = [];
  for (const { analyser, rulesFailure, modelFailure } of outcomes) {
    if (rulesFailure !== undefined) failed.push({ analyser: analyser.name, method: 'rules', reason: rulesFailure });
    if (modelFailure === undefined) continue;
    const deadLetter = createDeadLetter({ analyser: analyser.name, server: ctx.config.name, window: ctx.window, generatedAt, ...modelFailure });
    await deps.deadLetters.write(deadLetter);
    failed.push({ analyser: analyser.name, method: 'model', reason: deadLetter.reason, deadLetter: deadLetter.id });
  }

  return {
    server: ctx.config.name,
    generatedAt,
    window: ctx.window,
    findings: withRelated(merge(outcomes.flatMap((o) => o.findings)).sort(byPriority)),
    notApplicable: outcomes.flatMap((o) => (o.notApplicable === true ? [{ analyser: o.analyser.name }] : [])),
    failed: failed.sort(byAnalyserThenMethod),
  };
}

async function runAnalyser(analyser: Analyser, ctx: AdaptContext, signals: Signals, deps: AnalyserDeps): Promise<AnalyserOutcome> {
  if (!analyser.appliesTo(ctx)) return { analyser, findings: [], notApplicable: true };
  const rules = await runRules(analyser, ctx, signals, deps);
  const ruleFindings = 'findings' in rules ? rules.findings.map((f): Finding => ({ ...f, method: 'rules' })) : [];
  const rulesOutcome = { analyser, findings: ruleFindings, ...('failure' in rules ? { rulesFailure: rules.failure } : {}) };
  if (analyser.modelStep === undefined) return rulesOutcome;

  const run = { analyser, step: analyser.modelStep, ctx, signals, ruleFindings: 'findings' in rules ? rules.findings : [] };
  const model = await runModelStep(run, deps.model);
  return 'failure' in model
    ? { ...rulesOutcome, modelFailure: { ...model.failure, promptVersion: analyser.modelStep.prompt.version } }
    : { ...rulesOutcome, findings: [...ruleFindings, ...model.findings] };
}

async function runRules(analyser: Analyser, ctx: AdaptContext, signals: Signals, deps: AnalyserDeps): Promise<RulesOutcome> {
  try {
    return validate(analyser, await analyser.analyse(ctx, signals, deps));
  } catch (error) {
    return { failure: errorReason(error) };
  }
}

function contextFor(analyser: Analyser, ctx: AdaptContext): AdaptContext {
  const { source, ...withoutSource } = ctx;
  return analyser.category === 'security' || source === undefined ? ctx : withoutSource;
}

function validate(analyser: Analyser, raw: readonly unknown[]): RulesOutcome {
  const findings: RuleFinding[] = [];
  for (const candidate of raw) {
    const parsed = RuleFindingSchema.safeParse(candidate);
    if (!parsed.success) return { failure: `invalid finding: ${z.prettifyError(parsed.error)}` };
    const finding = parsed.data;
    if (finding.analyser !== analyser.name) {
      return { failure: `finding from ${finding.analyser}, expected ${analyser.name}` };
    }
    if (finding.category !== analyser.category) {
      return { failure: `finding with category ${finding.category}, expected ${analyser.category}` };
    }
    findings.push(finding);
  }
  return { findings };
}

function merge(findings: readonly Finding[]): Finding[] {
  const byId = new Map<string, Finding>();
  for (const finding of findings) {
    const existing = byId.get(finding.id);
    byId.set(finding.id, existing === undefined ? finding : mergePair(existing, finding));
  }
  return [...byId.values()];
}

function mergePair(a: Finding, b: Finding): Finding {
  const evidence = new Map([...a.evidence, ...b.evidence].map((e) => [canonicalJson(e), e]));
  return {
    ...a,
    urgency: URGENCY_RANK[b.urgency] < URGENCY_RANK[a.urgency] ? b.urgency : a.urgency,
    confidence: Math.max(a.confidence, b.confidence),
    evidence: [...evidence.values()],
  };
}

const withRelated = (findings: readonly Finding[]): Finding[] =>
  findings.map((finding) => ({
    ...finding,
    related: findings
      .filter((other) => other.id !== finding.id && other.target.kind === finding.target.kind && other.target.name === finding.target.name)
      .map((other) => other.id),
  }));

const byPriority = (a: Finding, b: Finding): number =>
  URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency] || b.confidence - a.confidence || compareStrings(a.id, b.id);

const byAnalyserThenMethod = (a: Failure, b: Failure): number =>
  compareStrings(a.analyser, b.analyser) || (a.method === b.method ? 0 : a.method === 'rules' ? -1 : 1);

const compareStrings = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
