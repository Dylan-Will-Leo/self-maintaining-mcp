import { z } from 'zod';
import { AnalyserNameSchema, FindingSchema } from './finding.js';
import { TimestampSchema } from './timestamp.js';

const FailureSchema = z
  .discriminatedUnion('method', [
    z.strictObject({ analyser: AnalyserNameSchema, method: z.literal('rules'), reason: z.string().min(1) }),
    z.strictObject({ analyser: AnalyserNameSchema, method: z.literal('model'), reason: z.string().min(1), deadLetter: z.string().min(1) }),
  ])
  .readonly();

export const AdaptReportSchema = z
  .strictObject({
    server: z.string().min(1),
    generatedAt: TimestampSchema,
    window: z.strictObject({ from: TimestampSchema, to: TimestampSchema }).readonly(),
    findings: z.array(FindingSchema).readonly(),
    notApplicable: z.array(z.strictObject({ analyser: AnalyserNameSchema }).readonly()).readonly(),
    failed: z.array(FailureSchema).readonly(),
  })
  .readonly();

export type AdaptReport = z.infer<typeof AdaptReportSchema>;
export type Failure = z.infer<typeof FailureSchema>;
