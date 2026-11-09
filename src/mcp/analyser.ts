import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { Clock, FindingCategory } from '../shared/index.js';
import type { AdaptContext } from './adapt-context.js';
import type { AnalyserName, Finding, RuleFinding } from './finding.js';
import type { AnalyserPrompt } from './prompts/shared.js';
import type { Signals } from './signals.js';

export type AnalyserDeps = { readonly clock: Clock; readonly model: BaseChatModel };

export type ModelStep = {
  readonly prompt: AnalyserPrompt;
  readonly targetKind: Finding['target']['kind'];
  input(ctx: AdaptContext, signals: Signals, ruleFindings: readonly RuleFinding[]): Record<string, string>;
  targets(ctx: AdaptContext, signals: Signals): ReadonlySet<string>;
  readonly evidenceDetail?: (detail: string) => string;  // rewrites each model evidence detail before it reaches the report
};

export type Analyser = {
  readonly name: AnalyserName;
  readonly category: FindingCategory;
  appliesTo(ctx: AdaptContext): boolean;
  analyse(ctx: AdaptContext, signals: Signals, deps: AnalyserDeps): Promise<readonly RuleFinding[]>;
  readonly modelStep?: ModelStep | undefined;
};
