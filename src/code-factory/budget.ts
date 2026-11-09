import { z } from 'zod';
import type { ModelPrice } from '../shared/index.js';
import type { MemoryAgent } from './memory-store.js';

export type RunBudget = {
  readonly maxWorkItems: number;  // follow-ups count too
  readonly maxReviewRounds: number;  // per work item
  readonly maxCostUsd: number;
};

export const DEFAULT_RUN_BUDGET: RunBudget = { maxWorkItems: 10, maxReviewRounds: 3, maxCostUsd: 5 };

export class BudgetSpent extends Error {
  override readonly name = 'BudgetSpent';
}

export type TokenUsage = { readonly inputTokens: number; readonly outputTokens: number };

export type RunSpend = {
  readonly charge: (agent: MemoryAgent, usage: TokenUsage) => void;
  readonly assertCanCall: () => void;  // throws BudgetSpent once the cost budget is spent
  readonly startWorkItem: () => string | undefined;  // counts the work item, or returns why it can't start
  readonly costUsd: () => number;
};

export function createRunBudget(budget: RunBudget, prices: Readonly<Record<MemoryAgent, ModelPrice>>): RunSpend {
  let costUsd = 0;
  let started = 0;
  const costSpent = (): string | undefined =>
    costUsd >= budget.maxCostUsd ? `the run spent US$${costUsd.toFixed(2)} of its US$${budget.maxCostUsd.toFixed(2)} model cost budget` : undefined;
  return {
    charge: (agent, { inputTokens, outputTokens }) => {
      const price = prices[agent];
      costUsd += (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
    },
    assertCanCall: () => {
      const spent = costSpent();
      if (spent !== undefined) throw new BudgetSpent(spent);
    },
    startWorkItem: () => {
      const stop = started >= budget.maxWorkItems ? `the run started its maximum of ${budget.maxWorkItems} work items` : costSpent();
      if (stop === undefined) started += 1;
      return stop;
    },
    costUsd: () => costUsd,
  };
}

const UsageMetadataSchema = z.object({ input_tokens: z.number().nonnegative(), output_tokens: z.number().nonnegative() });

// A call whose cost can't be counted fails, so the cost budget is never skipped.
export function tokenUsage(raw: unknown): TokenUsage {
  const usage = UsageMetadataSchema.safeParse(typeof raw === 'object' && raw !== null && 'usage_metadata' in raw ? raw.usage_metadata : undefined);
  if (!usage.success) throw new Error('the model reported no token usage, so its cost cannot be counted against the run budget');
  return { inputTokens: usage.data.input_tokens, outputTokens: usage.data.output_tokens };
}
