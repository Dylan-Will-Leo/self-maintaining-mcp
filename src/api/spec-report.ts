import { z } from 'zod';
import { FindingMethodSchema, TimestampSchema } from '../shared/index.js';
import { ApiAnalyserNameSchema, FindingSchema } from './finding.js';

const ReportDeadLetterSchema = z
  .strictObject({ analyser: ApiAnalyserNameSchema, method: FindingMethodSchema, id: z.string().min(1), reason: z.string().min(1) })
  .readonly();

export const SpecReportSchema = z
  .strictObject({
    server: z.string().min(1),
    generatedAt: TimestampSchema,
    spec: z.strictObject({ title: z.string().min(1), before: z.string().min(1), after: z.string().min(1) }).readonly(),
    findings: z.array(FindingSchema).readonly(),
    skipped: z.array(z.strictObject({ analyser: ApiAnalyserNameSchema, reason: z.string().min(1) }).readonly()).readonly(),
    deadLetters: z.array(ReportDeadLetterSchema).readonly(),
  })
  .readonly();

export type SpecReport = z.infer<typeof SpecReportSchema>;
