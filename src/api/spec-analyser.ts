import type { Clock } from '../shared/index.js';
import type { ApiAnalyserName, RuleFinding } from './finding.js';
import type { SpecContext } from './spec-context.js';
import type { SpecDelta } from './spec-delta.js';

export type AnalyserDeps = { readonly clock: Clock };

export type SpecAnalyser = {
  readonly name: ApiAnalyserName;
  readonly category: 'compatibility' | 'coverage';
  appliesTo(ctx: SpecContext): boolean;
  analyse(ctx: SpecContext, delta: SpecDelta, deps: AnalyserDeps): Promise<readonly RuleFinding[]>;
};
