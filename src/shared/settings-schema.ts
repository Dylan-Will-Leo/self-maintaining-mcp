import { z } from 'zod';

export const RateSchema = z.number().min(0).max(1);

// Model limits shared by every agent settings file.
export const ModelSectionSchema = z
  .strictObject({
    timeoutMs: z.int().positive().max(300_000),
    maxRetries: z.int().nonnegative().max(5),
    maxTokens: z.int().positive().max(16_000),
    temperature: z.number().min(0).max(1),
    findingConfidence: RateSchema,
  })
  .readonly();

export const DeadLetterOutputCharsSchema = z.int().positive().max(20_000);
