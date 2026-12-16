import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { z } from 'zod';
import { type Clock, createDeadLetter, type DeadLetterSink, errorReason, mergeFindings, type ModelStepFailure } from '../shared/index.js';
import { type Finding, type RuleFinding, RuleFindingSchema } from './finding.js';
import { runSpecModelStep } from './model-step.js';
import { computeObservationSignals, type ObservationSignals, signalsDisagree } from './observation-signals.js';
import type { AnalyserDeps, SpecAnalyser } from './spec-analyser.js';
import type { SpecContext } from './spec-context.js';
import { computeSpecDelta, type SpecDelta } from './spec-delta.js';
import type { SpecReport } from './spec-report.js';
import type { SpecSettings } from './spec-settings.js';
import { checkBindings } from './tool-bindings.js';

export type RunSpecAgentDeps = {
  readonly settings: SpecSettings;
  readonly analysers: readonly SpecAnalyser[];
  readonly clock: Clock;
  readonly model: BaseChatModel;
  readonly deadLetters: DeadLetterSink;
};

type Outcome = {
  readonly findings: readonly Finding[];
  readonly skipped?: string;
  readonly modelFailure?: ModelStepFailure & { readonly promptVersion: number };
};

type RulesOutcome = { readonly findings: readonly RuleFinding[] } | { readonly skipped: string };

const isEmpty = (delta: SpecDelta): boolean =>
  delta.matched.length === 0 && delta.added.length === 0 && delta.removed.length === 0 && delta.servers.length === 0;

export async function runSpecAgent(ctx: SpecContext, deps: RunSpecAgentDeps): Promise<SpecReport> {
  const bindings = checkBindings(ctx.bindings, ctx.before, ctx.tools);
  const delta = computeSpecDelta(ctx.before, ctx.after, bindings);
  const now = deps.clock();
  const signals = computeObservationSignals(ctx, { now, trafficWindowHours: deps.settings.signals.trafficWindowHours });
  const generatedAt = now.toISOString();
  const analyserDeps: AnalyserDeps = { clock: deps.clock };
  const sections = new Map<string, { readonly enabled: boolean }>(Object.entries(deps.settings.analysers));

  const outcomes = isEmpty(delta) && !signalsDisagree(signals, ctx.after) && ctx.changelog === undefined
    ? []
    : await Promise.all(
        deps.analysers.map(async (analyser) => ({
          analyser,
          outcome: sections.get(analyser.name)?.enabled === false ? { findings: [], skipped: 'disabled in spec.yaml' } : await runAnalyser(analyser, ctx, delta, signals, analyserDeps, deps),
        })),
      );

  const step = { server: ctx.server, spec: { before: ctx.before.version, after: ctx.after.version }, generatedAt };
  const deadLetterSettings = { analysers: { 'secret-exposure': deps.settings.report.redaction }, report: deps.settings.report };
  const deadLetters = outcomes
    .flatMap(({ analyser, outcome: { modelFailure } }) => (modelFailure === undefined ? [] : [{ analyser: analyser.name, failure: modelFailure }]))
    .sort((a, b) => (a.analyser < b.analyser ? -1 : a.analyser > b.analyser ? 1 : 0))
    .map(({ analyser, failure }) => ({ ...createDeadLetter({ analyser, method: 'model', ...step, ...failure }, deadLetterSettings), analyser }));
  for (const deadLetter of deadLetters) await deps.deadLetters.write(deadLetter);

  return {
    server: ctx.server,
    generatedAt,
    spec: { title: ctx.after.title, before: ctx.before.version, after: ctx.after.version },
    findings: mergeFindings(outcomes.flatMap(({ outcome }) => outcome.findings)),
    skipped: outcomes.flatMap(({ analyser, outcome }) => (outcome.skipped === undefined ? [] : [{ analyser: analyser.name, reason: outcome.skipped }])),
    deadLetters: deadLetters.map(({ analyser, method, id, reason }) => ({ analyser, method, id, reason })),
  };
}

async function runAnalyser(analyser: SpecAnalyser, ctx: SpecContext, delta: SpecDelta, signals: ObservationSignals, analyserDeps: AnalyserDeps, deps: RunSpecAgentDeps): Promise<Outcome> {
  const rules = await runRules(analyser, ctx, delta, signals, analyserDeps);
  if ('skipped' in rules) return { findings: [], skipped: rules.skipped };
  const ruleFindings = rules.findings.map((f): Finding => ({ ...f, method: 'rules' }));
  if (analyser.modelStep === undefined) return { findings: ruleFindings };

  const run = { analyser, step: analyser.modelStep, ctx, delta, signals, ruleFindings: rules.findings };
  const model = await runSpecModelStep(run, deps.model, deps.settings.model.findingConfidence);
  return 'failure' in model
    ? { findings: ruleFindings, modelFailure: { ...model.failure, promptVersion: analyser.modelStep.prompt.version } }
    : { findings: [...ruleFindings, ...model.findings] };
}

async function runRules(analyser: SpecAnalyser, ctx: SpecContext, delta: SpecDelta, signals: ObservationSignals, deps: AnalyserDeps): Promise<RulesOutcome> {
  try {
    if (!analyser.appliesTo(ctx)) return { skipped: 'does not apply' };
    return validate(analyser, await analyser.analyse(ctx, delta, signals, deps));
  } catch (error) {
    return { skipped: errorReason(error) };
  }
}

function validate(analyser: SpecAnalyser, raw: readonly unknown[]): RulesOutcome {
  const findings: RuleFinding[] = [];
  for (const candidate of raw) {
    const parsed = RuleFindingSchema.safeParse(candidate);
    if (!parsed.success) return { skipped: `invalid finding: ${z.prettifyError(parsed.error)}` };
    const finding: RuleFinding = parsed.data;
    if (finding.analyser !== analyser.name) return { skipped: `finding from ${finding.analyser}, expected ${analyser.name}` };
    if (finding.category !== analyser.category) return { skipped: `finding with category ${finding.category}, expected ${analyser.category}` };
    findings.push(finding);
  }
  return { findings };
}
