import type { AdaptContext } from './adapt-context.js';
import type { Clock } from './clock.js';
import type { AnalyserName, Finding, FindingCategory } from './finding.js';
import type { Signals } from './signals.js';

export type AnalyserDeps = { readonly clock: Clock };

export type Analyser = {
  readonly name: AnalyserName;
  readonly category: FindingCategory;
  appliesTo(ctx: AdaptContext): boolean;
  analyse(ctx: AdaptContext, signals: Signals, deps: AnalyserDeps): Promise<readonly Finding[]>;
};
