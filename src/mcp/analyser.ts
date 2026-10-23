import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { ChatPromptTemplate } from '@langchain/core/prompts';
import type { AdaptContext } from './adapt-context.js';
import type { Clock } from './clock.js';
import type { AnalyserName, Finding, FindingCategory, RuleFinding } from './finding.js';
import type { Signals } from './signals.js';

export type AnalyserDeps = { readonly clock: Clock; readonly model: BaseChatModel };

export type ModelStep = {
  readonly prompt: ChatPromptTemplate;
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
