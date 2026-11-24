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

// Labels are quoted in finding evidence, which PIPELINE's model reads, so they stay short plain text.
export const LabelSchema = z.string().regex(/^[A-Za-z0-9 _.,'()-]{1,40}$/, "must be 1 to 40 letters, digits, spaces or _.,'()-");

// The redaction rules: adapt's secret-exposure section and spec's report.redaction.
export const SECRET_RULES_SHAPE = {
  minSecretLength: z.int().positive(),
  secretNames: z.array(z.string().regex(/^[A-Za-z]{2,20}$/, 'must be 2 to 20 letters')).readonly(),
  keyShapes: z
    .array(z.strictObject({ prefix: z.string().regex(/^[A-Za-z0-9_-]{2,20}$/, 'must be 2 to 20 letters, digits, _ or -'), label: LabelSchema }).readonly())
    .readonly(),
} as const;
