import type { Clock } from '../shared/index.js';
import type { ApiAnalyserName, RuleFinding } from './finding.js';
import type { ObservationSignals } from './observation-signals.js';
import type { SpecAnalyserPrompt } from './prompts/shared.js';
import type { SpecContext } from './spec-context.js';
import type { SpecDelta } from './spec-delta.js';

export type AnalyserDeps = { readonly clock: Clock };

// Every API model finding targets an operation, so a step names no target kind.
export type SpecModelStep = {
  readonly prompt: SpecAnalyserPrompt;
  input(ctx: SpecContext, delta: SpecDelta, ruleFindings: readonly RuleFinding[]): Record<string, string>;
  targets(ctx: SpecContext, delta: SpecDelta, ruleFindings: readonly RuleFinding[]): ReadonlySet<string>;  // none means the step makes no model call
};

export type SpecAnalyser = {
  readonly name: ApiAnalyserName;
  readonly category: 'compatibility' | 'coverage';
  appliesTo(ctx: SpecContext): boolean;
  analyse(ctx: SpecContext, delta: SpecDelta, signals: ObservationSignals, deps: AnalyserDeps): Promise<readonly RuleFinding[]>;
  readonly modelStep?: SpecModelStep | undefined;
};
