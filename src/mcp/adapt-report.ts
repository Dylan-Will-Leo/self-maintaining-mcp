import { z } from 'zod';
import { AnalyserNameSchema, FindingSchema } from './finding.js';
import { TimestampSchema } from './timestamp.js';

export const AdaptReportSchema = z
  .strictObject({
    server: z.string().min(1),
    generatedAt: TimestampSchema,
    window: z.strictObject({ from: TimestampSchema, to: TimestampSchema }).readonly(),
    findings: z.array(FindingSchema).readonly(),
    skipped: z.array(z.strictObject({ analyser: AnalyserNameSchema, reason: z.string().min(1) }).readonly()).readonly(),
    deadLetters: z
      .array(z.strictObject({ analyser: AnalyserNameSchema, id: z.string().min(1), reason: z.string().min(1) }).readonly())
      .readonly(),
  })
  .readonly();

export type AdaptReport = z.infer<typeof AdaptReportSchema>;
