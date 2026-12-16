import { parse } from 'yaml';
import { z } from 'zod';
import { DeadLetterOutputCharsSchema, errorReason, ModelSectionSchema, RateSchema, SECRET_RULES_SHAPE, UrgencySchema } from '../shared/index.js';
import { InvalidApiInput, parseApiInput } from './invalid-api-input.js';

const SOURCE = 'spec.yaml';

const section = <S extends z.ZodRawShape>(shape: S) =>
  z.strictObject({ enabled: z.boolean().default(true), confidence: RateSchema, ...shape }).readonly();

export const SpecSettingsSchema = z
  .strictObject({
    analysers: z
      .strictObject({
        'removed-operations': section({}),
        'breaking-requests': section({}),
        'breaking-responses': section({}),
        'auth-changes': section({ serverConfidence: RateSchema }),
        'deprecated-operations': section({ sunsetWithinDays: z.int().positive() }),
        'renamed-operations': section({ candidateConfidence: RateSchema }),
        'spec-drift': section({ boundUrgency: UrgencySchema, unboundUrgency: UrgencySchema, extraFieldUrgency: UrgencySchema }),
        'deprecation-headers': section({ sunsetWithinDays: z.int().positive(), nearSunsetUrgency: UrgencySchema, urgency: UrgencySchema }),
        'changelog-review': section({ changelogChars: z.int().positive() }),
        'new-operations': section({}),
        'new-fields': section({}),
        'undocumented-operations': section({ minCalls: z.int().positive() }),
      })
      .readonly(),
    signals: z.strictObject({ trafficWindowHours: z.int().positive().default(168) }).readonly().prefault({}),
    model: ModelSectionSchema,
    report: z.strictObject({ deadLetterOutputChars: DeadLetterOutputCharsSchema, redaction: z.strictObject(SECRET_RULES_SHAPE).readonly() }).readonly(),
  })
  .readonly();

export type SpecSettings = z.infer<typeof SpecSettingsSchema>;
export type SpecAnalyserSettings<N extends keyof SpecSettings['analysers']> = SpecSettings['analysers'][N];

// No server override: loosening a compatibility finding per server hides a breaking change.
export function parseSpecSettings(text: string): SpecSettings {
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (error) {
    throw new InvalidApiInput(SOURCE, errorReason(error), { cause: error });
  }
  return parseApiInput(SpecSettingsSchema, raw, SOURCE);
}
