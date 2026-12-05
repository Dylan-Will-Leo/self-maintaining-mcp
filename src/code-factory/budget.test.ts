import { AIMessage } from '@langchain/core/messages';
import { describe, expect, it } from 'vitest';
import type { ModelPrice } from '../shared/index.js';
import { BudgetSpent, createRunBudget, DEFAULT_RUN_BUDGET, type RunBudget, tokenUsage } from './budget.js';
import type { MemoryAgent } from './memory-store.js';

const pricesOf = (price: ModelPrice): Record<MemoryAgent, ModelPrice> => ({
  tester: price,
  reviewer: { input: price.input * 5, output: price.output * 5 },
  'tool-design': price,
  'tool-performance': price,
  'access-control': price,
  'security-hardening': price,
  'api-compatibility': price,
  'api-coverage': price,
});

const aBudget = (overrides: Partial<RunBudget> = {}) => createRunBudget({ ...DEFAULT_RUN_BUDGET, ...overrides }, pricesOf({ input: 3, output: 15 }));

describe('createRunBudget', () => {
  it('charge_tokensOfTwoAgents_returnsEachCallsCostAtItsAgentsPrice', () => {
    const budget = aBudget();

    expect([
      budget.charge('tester', 'work-item-a', { inputTokens: 1_000_000, outputTokens: 100_000 }),
      budget.charge('reviewer', 'work-item-a', { inputTokens: 200_000, outputTokens: 0 }),
    ]).toEqual([4.5, 3]);
  });

  it('summary_callsOfTwoAgentsOnTwoWorkItems_totalsThemPerAgentAndPerWorkItem', () => {
    const budget = aBudget();
    budget.charge('tester', 'work-item-a', { inputTokens: 1_000_000, outputTokens: 100_000 });
    budget.charge('reviewer', 'work-item-a', { inputTokens: 200_000, outputTokens: 0 });
    budget.charge('tester', 'work-item-b', { inputTokens: 0, outputTokens: 200_000 });

    expect(budget.summary()).toEqual({
      totalUsd: 10.5,
      inputTokens: 1_200_000,
      outputTokens: 300_000,
      byAgent: { tester: 7.5, reviewer: 3 },
      byWorkItem: { 'work-item-a': 7.5, 'work-item-b': 3 },
    });
  });

  it('summary_noCalls_isZero', () => {
    expect(aBudget().summary()).toEqual({ totalUsd: 0, inputTokens: 0, outputTokens: 0, byAgent: {}, byWorkItem: {} });
  });

  it('assertCanCall_costBelowMax_doesNotThrow', () => {
    const budget = aBudget({ maxCostUsd: 5 });
    budget.charge('tester', 'work-item-a', { inputTokens: 1_000_000, outputTokens: 0 });

    expect(budget.assertCanCall).not.toThrow();
  });

  it('assertCanCall_costReachesMax_throwsBudgetSpent', () => {
    const budget = aBudget({ maxCostUsd: 3 });
    budget.charge('tester', 'work-item-a', { inputTokens: 1_000_000, outputTokens: 0 });

    expect(budget.assertCanCall).toThrow(BudgetSpent);
    expect(budget.assertCanCall).toThrow('the run spent US$3.00 of its US$3.00 model cost budget');
  });

  it('startWorkItem_underEveryLimit_returnsUndefined', () => {
    expect(aBudget().startWorkItem()).toBeUndefined();
  });

  it.each([
    ['MaxWorkItemsStarted', { maxWorkItems: 1 }, 0, 'the run started its maximum of 1 work items'],
    ['CostSpent', { maxCostUsd: 3 }, 1_000_000, 'the run spent US$3.00 of its US$3.00 model cost budget'],
  ] as const)('startWorkItem_%s_returnsWhyNot', (_, limits, inputTokens, reason) => {
    const budget = aBudget(limits);
    budget.startWorkItem();
    budget.charge('tester', 'work-item-a', { inputTokens, outputTokens: 0 });

    expect(budget.startWorkItem()).toBe(reason);
  });
});

describe('tokenUsage', () => {
  it('tokenUsage_messageWithUsageMetadata_returnsItsTokens', () => {
    const message = new AIMessage({ content: '' });
    Object.assign(message, { usage_metadata: { input_tokens: 120, output_tokens: 30, total_tokens: 150 } });

    expect(tokenUsage(message)).toEqual({ inputTokens: 120, outputTokens: 30 });
  });

  it.each([
    ['NoUsageMetadata', new AIMessage({ content: '' })],
    ['NotAMessage', undefined],
  ])('tokenUsage_%s_throwsSoTheCostIsNeverSkipped', (_, raw) => {
    expect(() => tokenUsage(raw)).toThrow('the model reported no token usage');
  });
});
