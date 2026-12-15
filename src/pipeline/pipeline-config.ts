import { z } from 'zod';

const positive = z.number().positive();

// Each key is optional: a missing one falls back to the code factory's DEFAULT_RUN_BUDGET.
const BudgetSchema = z
  .strictObject({ maxWorkItems: z.int().positive().optional(), maxReviewRounds: z.int().positive().optional(), maxCostUsd: positive.optional() })
  .readonly();

export const PipelineConfigSchema = z
  .strictObject({
    server: z.string().min(1),
    repo: z.string().min(1),
    githubRepo: z.string().regex(/^[\w.-]+\/[\w.-]+$/, 'must be owner/name'),
    tools: z.strictObject({ command: z.array(z.string().min(1)).min(1).readonly() }).readonly(),
    source: z.array(z.string().min(1)).readonly(),
    budget: BudgetSchema.optional(),
  })
  .readonly();

export type PipelineConfig = z.infer<typeof PipelineConfigSchema>;
