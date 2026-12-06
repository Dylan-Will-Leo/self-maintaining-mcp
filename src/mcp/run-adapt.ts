import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { z } from 'zod';
import { type AnalyserDeadLetterInput, callCostUsd, type Clock, createDeadLetter, type DeadLetterSink, errorReason, mergeFindings, type ModelPrice, type ModelStepFailure, type TokenUsage } from '../shared/index.js';
import type { AdaptContext } from './adapt-context.js';
import type { AdaptSettings } from './adapt-settings.js';
import type { AdaptCost, AdaptReport } from './adapt-report.js';
import type { Analyser, AnalyserDeps } from './analyser.js';
import { type AnalyserName, type Finding, type RuleFinding, RuleFindingSchema } from './finding.js';
import { InvalidAdaptInput } from './invalid-adapt-input.js';
import { runModelStep } from './model-step.js';
import { computeSignals, type Signals } from './signals.js';

export type RunAdaptDeps = {
  readonly settings: AdaptSettings;
  readonly analysers: readonly Analyser[];
  readonly clock: Clock;
  readonly model: BaseChatModel;
  readonly price?: ModelPrice;  // the analyser model's price. Without it, tokens are still counted and the cost is unpriced
  readonly deadLetters: DeadLetterSink;
};

type AnalyserOutcome = {
  readonly analyser: Analyser;
  readonly findings: readonly Finding[];
  readonly skipped?: string;
  readonly rulesFailure?: string;
  readonly modelFailure?: ModelStepFailure & { readonly promptVersion: number };
  readonly usage?: readonly (TokenUsage | undefined)[];
};
type RulesOutcome = { readonly findings: readonly RuleFinding[] } | { readonly failure: string };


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
  const sections = new Map<string, { readonly enabled: boolean }>(Object.entries(deps.settings.analysers));

  const outcomes = await Promise.all(
    deps.analysers.map((analyser) =>
      sections.get(analyser.name)?.enabled === false
        ? Promise.resolve<AnalyserOutcome>({ analyser, findings: [], skipped: 'disabled in adapt.yaml' })
        : runAnalyser(analyser, contextFor(analyser, inWindow), signals, analyserDeps, deps.settings.model.findingConfidence).catch(
            (error: unknown): AnalyserOutcome => ({ analyser, findings: [], rulesFailure: errorReason(error) }),
          ),
    ),
  );

  const step = { server: ctx.config.name, window: ctx.window, generatedAt };
  const deadLetters = outcomes
    .flatMap(({ analyser, rulesFailure, modelFailure }): (AnalyserDeadLetterInput & { readonly analyser: AnalyserName })[] => [
      ...(rulesFailure === undefined ? [] : [{ analyser: analyser.name, method: 'rules' as const, ...step, reason: rulesFailure }]),
      ...(modelFailure === undefined ? [] : [{ analyser: analyser.name, method: 'model' as const, ...step, ...modelFailure }]),
    ])
    .sort(byAnalyserThenMethod)
    .map((input) => ({ ...createDeadLetter(input, deps.settings), analyser: input.analyser }));
  for (const deadLetter of deadLetters) await deps.deadLetters.write(deadLetter);

  return {
    server: ctx.config.name,
    generatedAt,
    window: ctx.window,
    findings: mergeFindings(outcomes.flatMap((o) => o.findings)),
    skipped: outcomes.flatMap((o) => (o.skipped === undefined ? [] : [{ analyser: o.analyser.name, reason: o.skipped }])),
    deadLetters: deadLetters.map(({ analyser, method, id, reason }) => ({ analyser, method, id, reason })),
    overrides: deps.settings.overrides,
    cost: costOf(outcomes, deps.price),
  };
}

const FREE: ModelPrice = { input: 0, output: 0 };

// Prices summed tokens rather than adding per-call amounts, so the totals carry no floating point drift.
function costOf(outcomes: readonly AnalyserOutcome[], price: ModelPrice | undefined): AdaptCost {
  const byAnalyser = new Map<AnalyserName, { inputTokens: number; outputTokens: number }>();
  let calls = 0;
  let usageMissing = 0;
  for (const { analyser, usage = [] } of outcomes) {
    for (const call of usage) {
      calls += 1;
      if (call === undefined) usageMissing += 1;
      const tokens = byAnalyser.get(analyser.name) ?? { inputTokens: 0, outputTokens: 0 };
      byAnalyser.set(analyser.name, { inputTokens: tokens.inputTokens + (call?.inputTokens ?? 0), outputTokens: tokens.outputTokens + (call?.outputTokens ?? 0) });
    }
  }
  const total = [...byAnalyser.values()].reduce((sum, t) => ({ inputTokens: sum.inputTokens + t.inputTokens, outputTokens: sum.outputTokens + t.outputTokens }), { inputTokens: 0, outputTokens: 0 });
  return {
    totalUsd: callCostUsd(price ?? FREE, total),
    ...total,
    calls,
    byAnalyser: Object.fromEntries([...byAnalyser].map(([name, tokens]) => [name, callCostUsd(price ?? FREE, tokens)])),
    ...(usageMissing === 0 ? {} : { usageMissing }),
    ...(price === undefined && calls > 0 ? { unpriced: true as const } : {}),
  };
}

async function runAnalyser(
  analyser: Analyser,
  ctx: AdaptContext,
  signals: Signals,
  deps: AnalyserDeps,
  modelConfidence: number,
): Promise<AnalyserOutcome> {
  if (!analyser.appliesTo(ctx)) return { analyser, findings: [], skipped: 'does not apply' };
  const rules = await runRules(analyser, ctx, signals, deps);
  const ruleFindings = 'findings' in rules ? rules.findings.map((f): Finding => ({ ...f, method: 'rules' })) : [];
  const rulesOutcome = { analyser, findings: ruleFindings, ...('failure' in rules ? { rulesFailure: rules.failure } : {}) };
  if (analyser.modelStep === undefined) return rulesOutcome;

  const run = { analyser, step: analyser.modelStep, ctx, signals, ruleFindings: 'findings' in rules ? rules.findings : [] };
  const model = await runModelStep(run, deps.model, modelConfidence);
  return 'failure' in model
    ? { ...rulesOutcome, modelFailure: { ...model.failure, promptVersion: analyser.modelStep.prompt.version }, usage: model.usage }
    : { ...rulesOutcome, findings: [...ruleFindings, ...model.findings], usage: model.usage };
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

const byAnalyserThenMethod = (a: AnalyserDeadLetterInput, b: AnalyserDeadLetterInput): number =>
  compareStrings(a.analyser, b.analyser) || (a.method === b.method ? 0 : a.method === 'rules' ? -1 : 1);

const compareStrings = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
