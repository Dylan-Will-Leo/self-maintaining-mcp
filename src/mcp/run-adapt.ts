import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { z } from 'zod';
import {
  type AnalyserDeadLetterInput,
  callCostUsd,
  type Clock,
  createDeadLetter,
  type DeadLetterSink,
  errorReason,
  type FindingMethod,
  mergeFindings,
  type ModelPrice,
  type ModelStepFailure,
  type TokenUsage,
} from '../shared/index.js';
import type { AdaptContext } from './adapt-context.js';
import type { AdaptSettings } from './adapt-settings.js';
import type { AdaptCost, AdaptReport, ReportDeadLetter } from './adapt-report.js';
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

export type AnalyserStepDeps = Omit<RunAdaptDeps, 'analysers'>;

export type AnalyserStepResult = {
  readonly findings: readonly Finding[];  // only the step's own method
  readonly deadLetter?: ReportDeadLetter;
  readonly cost: AdaptCost;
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
type Prepared = { readonly inWindow: AdaptContext; readonly signals: Signals; readonly generatedAt: string };

export async function runAdapt(ctx: AdaptContext, deps: RunAdaptDeps): Promise<AdaptReport> {
  const { inWindow, signals, generatedAt } = prepare(ctx, deps.clock);
  const sections = new Map<string, { readonly enabled: boolean }>(Object.entries(deps.settings.analysers));

  const outcomes = await Promise.all(
    deps.analysers.map((analyser) =>
      sections.get(analyser.name)?.enabled === false
        ? Promise.resolve<AnalyserOutcome>({ analyser, findings: [], skipped: 'disabled in adapt.yaml' })
        : runAnalyser(analyser, inWindow, signals, deps, 'both'),
    ),
  );
  const deadLetters = await writeDeadLetters(outcomes, { server: ctx.config.name, window: ctx.window, generatedAt }, deps);

  return {
    server: ctx.config.name,
    generatedAt,
    window: ctx.window,
    findings: mergeFindings(outcomes.flatMap((o) => o.findings)),
    skipped: outcomes.flatMap((o) => (o.skipped === undefined ? [] : [{ analyser: o.analyser.name, reason: o.skipped }])),
    deadLetters,
    overrides: deps.settings.overrides,
    cost: costOf(outcomes, deps.price),
  };
}

// Reruns one method of one analyser, as a replay of its dead letter does. A model step still runs the rules, for their findings as
// input, but returns only its own findings and failure.
export async function runAnalyserStep(ctx: AdaptContext, analyser: Analyser, method: FindingMethod, deps: AnalyserStepDeps): Promise<AnalyserStepResult> {
  if (method === 'model' && analyser.modelStep === undefined) throw new InvalidAdaptInput('method', `${analyser.name} has no model step`);
  const { inWindow, signals, generatedAt } = prepare(ctx, deps.clock);
  const outcome = await runAnalyser(analyser, inWindow, signals, deps, method);
  if (outcome.skipped !== undefined) throw new InvalidAdaptInput('analyser', `${analyser.name} ${outcome.skipped} to this context`);
  const [deadLetter] = await writeDeadLetters([outcome], { server: ctx.config.name, window: ctx.window, generatedAt }, deps);
  return { findings: outcome.findings, ...(deadLetter === undefined ? {} : { deadLetter }), cost: costOf([outcome], deps.price) };
}

function prepare(ctx: AdaptContext, clock: Clock): Prepared {
  const from = Date.parse(ctx.window.from);
  const to = Date.parse(ctx.window.to);
  if (!(from < to)) {
    throw new InvalidAdaptInput('window', `from ${ctx.window.from} must be before to ${ctx.window.to}`);
  }
  const events = ctx.events.filter((e) => {
    const ts = Date.parse(e.ts);
    return ts >= from && ts <= to;
  });
  return { inWindow: { ...ctx, events }, signals: computeSignals(events), generatedAt: clock().toISOString() };
}

type FailedStep = { readonly server: string; readonly window: AdaptContext['window']; readonly generatedAt: string };

async function writeDeadLetters(outcomes: readonly AnalyserOutcome[], step: FailedStep, deps: AnalyserStepDeps): Promise<ReportDeadLetter[]> {
  const deadLetters = outcomes
    .flatMap(({ analyser, rulesFailure, modelFailure }): (AnalyserDeadLetterInput & { readonly analyser: AnalyserName })[] => [
      ...(rulesFailure === undefined ? [] : [{ analyser: analyser.name, method: 'rules' as const, ...step, reason: rulesFailure }]),
      ...(modelFailure === undefined ? [] : [{ analyser: analyser.name, method: 'model' as const, ...step, ...modelFailure }]),
    ])
    .sort(byAnalyserThenMethod)
    .map((input) => ({ ...createDeadLetter(input, deps.settings), analyser: input.analyser }));
  for (const deadLetter of deadLetters) await deps.deadLetters.write(deadLetter);
  return deadLetters.map(({ analyser, method, id, reason }) => ({ analyser, method, id, reason }));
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

// only: 'both' on a full run. 'rules' skips the model step; 'model' drops the rule findings and any rules failure.
async function runAnalyser(analyser: Analyser, inWindow: AdaptContext, signals: Signals, deps: AnalyserStepDeps, only: FindingMethod | 'both'): Promise<AnalyserOutcome> {
  try {
    return await runAnalyserMethods(analyser, contextFor(analyser, inWindow), signals, deps, only);
  } catch (error) {
    return { analyser, findings: [], rulesFailure: errorReason(error) };
  }
}

async function runAnalyserMethods(analyser: Analyser, ctx: AdaptContext, signals: Signals, deps: AnalyserStepDeps, only: FindingMethod | 'both'): Promise<AnalyserOutcome> {
  if (!analyser.appliesTo(ctx)) return { analyser, findings: [], skipped: 'does not apply' };
  const analyserDeps: AnalyserDeps = { clock: deps.clock, model: deps.model };
  const rules = await runRules(analyser, ctx, signals, analyserDeps);
  const ruleFindings = 'findings' in rules ? rules.findings.map((f): Finding => ({ ...f, method: 'rules' })) : [];
  const rulesOutcome = only === 'model' ? { analyser, findings: [] } : { analyser, findings: ruleFindings, ...('failure' in rules ? { rulesFailure: rules.failure } : {}) };
  if (analyser.modelStep === undefined || only === 'rules') return rulesOutcome;

  const run = { analyser, step: analyser.modelStep, ctx, signals, ruleFindings: 'findings' in rules ? rules.findings : [] };
  const model = await runModelStep(run, deps.model, deps.settings.model.findingConfidence);
  return 'failure' in model
    ? { ...rulesOutcome, modelFailure: { ...model.failure, promptVersion: analyser.modelStep.prompt.version }, usage: model.usage }
    : { ...rulesOutcome, findings: [...rulesOutcome.findings, ...model.findings], usage: model.usage };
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
