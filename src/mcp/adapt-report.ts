import { z } from 'zod';
import { FindingMethodSchema, TimestampSchema } from '../shared/index.js';
import { SettingsOverrideSchema } from './adapt-settings.js';
import { AnalyserNameSchema, FindingSchema } from './finding.js';

const ReportDeadLetterSchema = z
  .strictObject({ analyser: AnalyserNameSchema, method: FindingMethodSchema, id: z.string().min(1), reason: z.string().min(1) })
  .readonly();

// usageMissing: calls whose provider reported no token usage, counted at zero. Absent when every call reported it.
// unpriced: the analyser model has no price, so totalUsd is 0 and only the tokens are known.
const AdaptCostSchema = z
  .strictObject({
    totalUsd: z.number().nonnegative(),
    inputTokens: z.int().nonnegative(),
    outputTokens: z.int().nonnegative(),
    calls: z.int().nonnegative(),
    byAnalyser: z.partialRecord(AnalyserNameSchema, z.number().nonnegative()).readonly(),
    usageMissing: z.int().positive().optional(),
    unpriced: z.literal(true).optional(),
  })
  .readonly();

export const AdaptReportSchema = z
  .strictObject({
    server: z.string().min(1),
    generatedAt: TimestampSchema,
    window: z.strictObject({ from: TimestampSchema, to: TimestampSchema }).readonly(),
    findings: z.array(FindingSchema).readonly(),
    skipped: z.array(z.strictObject({ analyser: AnalyserNameSchema, reason: z.string().min(1) }).readonly()).readonly(),
    deadLetters: z.array(ReportDeadLetterSchema).readonly(),
    overrides: z.array(SettingsOverrideSchema).readonly(),
    cost: AdaptCostSchema.optional(),  // optional so reports written before it still parse
  })
  .readonly();

export type AdaptReport = z.infer<typeof AdaptReportSchema>;
export type ReportDeadLetter = z.infer<typeof ReportDeadLetterSchema>;
export type AdaptCost = z.infer<typeof AdaptCostSchema>;
