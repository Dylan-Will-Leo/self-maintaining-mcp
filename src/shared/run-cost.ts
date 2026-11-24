import type { ModelPrice } from './agent-config.js';

export type TokenUsage = { readonly inputTokens: number; readonly outputTokens: number };

// What a run's model calls cost, in full US$. Each area adds its own breakdown. Round only when rendering.
export type RunCost = { readonly totalUsd: number; readonly inputTokens: number; readonly outputTokens: number };

export const callCostUsd = ({ input, output }: ModelPrice, { inputTokens, outputTokens }: TokenUsage): number => (inputTokens * input + outputTokens * output) / 1_000_000;
