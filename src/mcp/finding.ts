import { z } from 'zod';

const ANALYSER_NAMES = [
  'unused-tools',
  'overused-tools',
  'tool-naming',
  'tool-schema',
  'tool-overlap',
  'tool-confusion',
  'tool-performance',
  'context-footprint',
  'chaining-patterns',
  'missing-tools',
  'expired-permissions',
  'dangerous-permissions',
  'unused-permissions',
  'middleware-audit',
  'api-keys',
  'mcp-oauth',
  'rug-pull',
  'prompt-injection',
  'transport-exposure',
  'secret-exposure',
  'usage-anomaly',
  'input-injection',
] as const;

export const AnalyserNameSchema = z.enum(ANALYSER_NAMES);
export const UrgencySchema = z.enum(['critical', 'high', 'medium', 'low']);
const FindingCategorySchema = z.enum(['optimisation', 'security']);
export const FindingMethodSchema = z.enum(['rules', 'model']);

export const EvidenceSchema = z
  .strictObject({
    source: z.enum(['logs', 'tools', 'config', 'permissions', 'source']),
    ref: z.string().min(1),
    detail: z.string().min(1),
  })
  .readonly();

const TargetSchema = z
  .strictObject({
    kind: z.enum(['tool', 'grant', 'config', 'middleware', 'server']),
    name: z.string().min(1),
  })
  .readonly();

const findingShape = {
  id: z.string().min(1),
  analyser: AnalyserNameSchema,
  category: FindingCategorySchema,
  urgency: UrgencySchema,
  confidence: z.number().min(0).max(1),
  target: TargetSchema,
  title: z.string().min(1),
  evidence: z.array(EvidenceSchema).min(1).readonly(),
  suggestion: z.string().min(1),
  related: z.array(z.string().min(1)).readonly(),
};

export const RuleFindingSchema = z.strictObject(findingShape).readonly();

export const FindingSchema = z.strictObject({ ...findingShape, method: FindingMethodSchema }).readonly();

export type AnalyserName = z.infer<typeof AnalyserNameSchema>;
export type Urgency = z.infer<typeof UrgencySchema>;
export type FindingCategory = z.infer<typeof FindingCategorySchema>;
export type FindingMethod = z.infer<typeof FindingMethodSchema>;
export type Evidence = z.infer<typeof EvidenceSchema>;
export type Finding = z.infer<typeof FindingSchema>;
export type RuleFinding = z.infer<typeof RuleFindingSchema>;
