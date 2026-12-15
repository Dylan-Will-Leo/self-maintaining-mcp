import { z } from 'zod';
import { callCostUsd, type ModelPrice, type RunCost, type TokenUsage } from '../shared/index.js';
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

// byAgent and byWorkItem hold only those that made a model call.
export type CodeFactoryCost = RunCost & {
  readonly byAgent: Readonly<Partial<Record<MemoryAgent, number>>>;
  readonly byWorkItem: Readonly<Record<string, number>>;
};

export type RunSpend = {
  readonly charge: (agent: MemoryAgent, workItem: string, usage: TokenUsage) => number;  // returns the call's cost
  readonly assertCanCall: () => void;  // throws BudgetSpent once the cost budget is spent
  readonly startWorkItem: () => string | undefined;  // counts the work item, or returns why it can't start
  readonly summary: () => CodeFactoryCost;
};

export function createRunBudget(budget: RunBudget, prices: Readonly<Record<MemoryAgent, ModelPrice>>): RunSpend {
  let totalUsd = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  const byAgent: Partial<Record<MemoryAgent, number>> = {};
  const byWorkItem: Record<string, number> = {};
  let started = 0;
  const costSpent = (): string | undefined =>
    totalUsd >= budget.maxCostUsd ? `the run spent US$${totalUsd.toFixed(2)} of its US$${budget.maxCostUsd.toFixed(2)} model cost budget` : undefined;
  return {
    charge: (agent, workItem, usage) => {
      const costUsd = callCostUsd(prices[agent], usage);
      totalUsd += costUsd;
      inputTokens += usage.inputTokens;
      outputTokens += usage.outputTokens;
      byAgent[agent] = (byAgent[agent] ?? 0) + costUsd;
      byWorkItem[workItem] = (byWorkItem[workItem] ?? 0) + costUsd;
      return costUsd;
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
    summary: () => ({ totalUsd, inputTokens, outputTokens, byAgent: { ...byAgent }, byWorkItem: { ...byWorkItem } }),
  };
}

const UsageMetadataSchema = z.object({ input_tokens: z.number().nonnegative(), output_tokens: z.number().nonnegative() });

// A call whose cost can't be counted fails, so the cost budget is never skipped.
export function tokenUsage(raw: unknown): TokenUsage {
  const usage = UsageMetadataSchema.safeParse(typeof raw === 'object' && raw !== null && 'usage_metadata' in raw ? raw.usage_metadata : undefined);
  if (!usage.success) throw new Error('the model reported no token usage, so its cost cannot be counted against the run budget');
  return { inputTokens: usage.data.input_tokens, outputTokens: usage.data.output_tokens };
}
