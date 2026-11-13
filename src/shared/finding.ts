import { z } from 'zod';

export const UrgencySchema = z.enum(['critical', 'high', 'medium', 'low']);
const FindingCategorySchema = z.enum(['optimisation', 'security', 'compatibility', 'coverage']);
export const FindingMethodSchema = z.enum(['rules', 'model']);

export const EvidenceSchema = z
  .strictObject({
    source: z.enum(['logs', 'tools', 'config', 'permissions', 'source', 'spec', 'probe', 'traffic', 'changelog']),
    ref: z.string().min(1),
    detail: z.string().min(1),
  })
  .readonly();

export const TargetSchema = z
  .strictObject({
    kind: z.enum(['tool', 'grant', 'config', 'middleware', 'server', 'operation']),
    name: z.string().min(1),
  })
  .readonly();

const findingShape = <A extends z.ZodType<string>>(analyser: A) => ({
  id: z.string().min(1),
  analyser,
  category: FindingCategorySchema,
  urgency: UrgencySchema,
  confidence: z.number().min(0).max(1),
  target: TargetSchema,
  title: z.string().min(1),
  evidence: z.array(EvidenceSchema).min(1).readonly(),
  suggestion: z.string().min(1),
  related: z.array(z.string().min(1)).readonly(),
});

export const ruleFindingSchema = <A extends z.ZodType<string>>(analyser: A) => z.strictObject(findingShape(analyser)).readonly();

export const findingSchema = <A extends z.ZodType<string>>(analyser: A) =>
  z.strictObject({ ...findingShape(analyser), method: FindingMethodSchema }).readonly();

export const RuleFindingSchema = ruleFindingSchema(z.string().min(1));
export const FindingSchema = findingSchema(z.string().min(1));

export type Urgency = z.infer<typeof UrgencySchema>;
export type FindingCategory = z.infer<typeof FindingCategorySchema>;
export type FindingMethod = z.infer<typeof FindingMethodSchema>;
export type Evidence = z.infer<typeof EvidenceSchema>;
export type Finding = z.infer<typeof FindingSchema>;
export type RuleFinding = z.infer<typeof RuleFindingSchema>;
