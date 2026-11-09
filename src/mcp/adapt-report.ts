import { z } from 'zod';
import { FindingMethodSchema, TimestampSchema } from '../shared/index.js';
import { SettingsOverrideSchema } from './adapt-settings.js';
import { AnalyserNameSchema, FindingSchema } from './finding.js';

const ReportDeadLetterSchema = z
  .strictObject({ analyser: AnalyserNameSchema, method: FindingMethodSchema, id: z.string().min(1), reason: z.string().min(1) })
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
  })
  .readonly();

export type AdaptReport = z.infer<typeof AdaptReportSchema>;
export type ReportDeadLetter = z.infer<typeof ReportDeadLetterSchema>;
