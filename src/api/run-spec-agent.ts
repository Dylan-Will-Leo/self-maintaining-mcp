import { z } from 'zod';
import { type Clock, errorReason, mergeFindings } from '../shared/index.js';
import { type Finding, type RuleFinding, RuleFindingSchema } from './finding.js';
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
};

type Outcome =
  | { readonly findings: readonly Finding[] }
  | { readonly skipped: string };

const isEmpty = (delta: SpecDelta): boolean =>
  delta.matched.length === 0 && delta.added.length === 0 && delta.removed.length === 0 && delta.servers.length === 0;

export async function runSpecAgent(ctx: SpecContext, deps: RunSpecAgentDeps): Promise<SpecReport> {
  const bindings = checkBindings(ctx.bindings, ctx.before, ctx.tools);
  const delta = computeSpecDelta(ctx.before, ctx.after, bindings);
  const analyserDeps: AnalyserDeps = { clock: deps.clock };
  const sections = new Map<string, { readonly enabled: boolean }>(Object.entries(deps.settings.analysers));

  const outcomes = isEmpty(delta)
    ? []
    : await Promise.all(
        deps.analysers.map(async (analyser) => ({
          analyser,
          outcome: sections.get(analyser.name)?.enabled === false ? { skipped: 'disabled in spec.yaml' } : await runAnalyser(analyser, ctx, delta, analyserDeps),
        })),
      );

  return {
    server: ctx.server,
    generatedAt: deps.clock().toISOString(),
    spec: { title: ctx.after.title, before: ctx.before.version, after: ctx.after.version },
    findings: mergeFindings(outcomes.flatMap(({ outcome }) => ('findings' in outcome ? outcome.findings : []))),
    skipped: outcomes.flatMap(({ analyser, outcome }) => ('skipped' in outcome ? [{ analyser: analyser.name, reason: outcome.skipped }] : [])),
    deadLetters: [],
  };
}

async function runAnalyser(analyser: SpecAnalyser, ctx: SpecContext, delta: SpecDelta, deps: AnalyserDeps): Promise<Outcome> {
  try {
    if (!analyser.appliesTo(ctx)) return { skipped: 'does not apply' };
    return validate(analyser, await analyser.analyse(ctx, delta, deps));
  } catch (error) {
    return { skipped: errorReason(error) };
  }
}

function validate(analyser: SpecAnalyser, raw: readonly unknown[]): Outcome {
  const findings: Finding[] = [];
  for (const candidate of raw) {
    const parsed = RuleFindingSchema.safeParse(candidate);
    if (!parsed.success) return { skipped: `invalid finding: ${z.prettifyError(parsed.error)}` };
    const finding: RuleFinding = parsed.data;
    if (finding.analyser !== analyser.name) return { skipped: `finding from ${finding.analyser}, expected ${analyser.name}` };
    if (finding.category !== analyser.category) return { skipped: `finding with category ${finding.category}, expected ${analyser.category}` };
    findings.push({ ...finding, method: 'rules' });
  }
  return { findings };
}
