import { z } from 'zod';
import { findingSchema, ruleFindingSchema } from '../shared/index.js';

const ANALYSER_NAMES = [
  'removed-operations',
  'breaking-requests',
  'breaking-responses',
  'auth-changes',
  'deprecated-operations',
  'renamed-operations',
  'spec-drift',
  'deprecation-headers',
  'changelog-review',
  'new-operations',
  'new-fields',
  'undocumented-operations',
] as const;

export const ApiAnalyserNameSchema = z.enum(ANALYSER_NAMES);

export const RuleFindingSchema = ruleFindingSchema(ApiAnalyserNameSchema);
export const FindingSchema = findingSchema(ApiAnalyserNameSchema);

export type ApiAnalyserName = z.infer<typeof ApiAnalyserNameSchema>;
export type Finding = z.infer<typeof FindingSchema>;
export type RuleFinding = z.infer<typeof RuleFindingSchema>;
