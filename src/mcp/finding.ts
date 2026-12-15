import { z } from 'zod';
import { findingSchema, ruleFindingSchema } from '../shared/index.js';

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
  'tool-shadowing',
] as const;

export const AnalyserNameSchema = z.enum(ANALYSER_NAMES);

export const RuleFindingSchema = ruleFindingSchema(AnalyserNameSchema);
export const FindingSchema = findingSchema(AnalyserNameSchema);

export type AnalyserName = z.infer<typeof AnalyserNameSchema>;
export type Finding = z.infer<typeof FindingSchema>;
export type RuleFinding = z.infer<typeof RuleFindingSchema>;
