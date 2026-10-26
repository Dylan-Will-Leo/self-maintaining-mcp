import { parse } from 'yaml';
import { z } from 'zod';
import { canonicalJson } from './canonical-json.js';
import { errorReason } from './error-reason.js';
import { UrgencySchema } from './finding.js';
import { InvalidAdaptInput, parseAdaptInput } from './invalid-adapt-input.js';

const rate = z.number().min(0).max(1);
const count = z.int().positive();
const positive = z.number().positive();

const compiles = (pattern: string, flags: string | undefined): boolean => {
  try {
    new RegExp(pattern, flags);
    return true;
  } catch {
    return false;
  }
};

// No g or y flag: a stateful regex would skip matches when reused across tool descriptions.
const PatternRuleSchema = z
  .strictObject({ label: z.string().min(1), pattern: z.string().min(1), flags: z.string().regex(/^[imsu]*$/).optional() })
  .refine(({ pattern, flags }) => compiles(pattern, flags), { message: 'pattern does not compile', path: ['pattern'] })
  .transform(({ label, pattern, flags }) => ({ label, pattern: new RegExp(pattern, flags) }))
  .readonly();

const section = <S extends z.ZodRawShape>(shape: S) => z.strictObject({ enabled: z.boolean().default(true), ...shape }).readonly();

export const AdaptSettingsSchema = z
  .strictObject({
    analysers: z
      .strictObject({
        'unused-tools': section({
          minWindowDays: positive,
          confidentWindowDays: positive,
          urgency: UrgencySchema,
          confidence: rate,
          shortWindowConfidence: rate,
        }),
        'overused-tools': section({ minCalls: count, share: rate, repeatRate: rate, urgency: UrgencySchema, confidence: rate }),
        'tool-naming': section({}),
        'tool-schema': section({ readVerbs: z.array(z.string().min(1)).readonly(), urgency: UrgencySchema, confidence: rate }),
        'tool-overlap': section({}),
        'tool-confusion': section({
          minSessions: count,
          confusedRate: rate,
          highToolErrorRate: rate,
          urgency: UrgencySchema,
          highToolErrorUrgency: UrgencySchema,
          confidence: rate,
        }),
        'tool-performance': section({
          minCalls: count,
          p95Ms: positive,
          failureRate: rate,
          highFailureRate: rate,
          urgency: UrgencySchema,
          highFailureUrgency: UrgencySchema,
          confidence: rate,
        }),
        'context-footprint': section({
          maxToolBytes: count,
          maxToolListBytes: count,
          maxOutputBytes: count,
          minCalls: count,
          urgency: UrgencySchema,
          confidence: rate,
        }),
        'chaining-patterns': section({ chainRate: rate, minSessions: count, minModelSessions: count, urgency: UrgencySchema, confidence: rate }),
        'missing-tools': section({}),
        'expired-permissions': section({ urgency: UrgencySchema, confidence: rate }),
        'dangerous-permissions': section({ wildcardUrgency: UrgencySchema, onlyReadsUrgency: UrgencySchema, confidence: rate }),
        'unused-permissions': section({
          minWindowDays: positive,
          unusedUrgency: UrgencySchema,
          unusedConfidence: rate,
          missingToolUrgency: UrgencySchema,
          missingToolConfidence: rate,
        }),
        'middleware-audit': section({ noGrantUrgency: UrgencySchema, noRateLimitUrgency: UrgencySchema, confidence: rate }),
        'api-keys': section({ maxKeyAgeDays: count, keysInQueryUrgency: UrgencySchema, keyAgeUrgency: UrgencySchema, confidence: rate }),
        'rug-pull': section({ newToolUrgency: UrgencySchema, changedToolUrgency: UrgencySchema, confidence: rate }),
        'prompt-injection': section({ rules: z.array(PatternRuleSchema).readonly(), urgency: UrgencySchema, confidence: rate }),
        'transport-exposure': section({ allInterfaces: z.array(z.string().min(1)).readonly(), urgency: UrgencySchema, confidence: rate }),
        'secret-exposure': section({
          minSecretLength: count,
          secretNames: z.array(z.string().min(1)).readonly(),
          keyShapes: z.array(z.strictObject({ prefix: z.string().min(1), label: z.string().min(1) }).readonly()).readonly(),
          urgency: UrgencySchema,
          confidence: rate,
        }),
        'usage-anomaly': section({ spikeFactor: positive, minSpikeCalls: count, urgency: UrgencySchema, confidence: rate }),
        'input-injection': section({ sinks: z.array(PatternRuleSchema).readonly(), urgency: UrgencySchema, confidence: rate }),
      })
      .readonly(),
    model: z
      .strictObject({
        timeoutMs: count,
        maxRetries: z.int().nonnegative(),
        maxTokens: count,
        temperature: z.number().min(0).max(2),
        findingConfidence: rate,
      })
      .readonly(),
    report: z.strictObject({ deadLetterOutputChars: count, quotedSpanChars: count }).readonly(),
  })
  .readonly();

export type AdaptSettings = z.infer<typeof AdaptSettingsSchema>;
export type AnalyserSettings<N extends keyof AdaptSettings['analysers']> = AdaptSettings['analysers'][N];
export type PatternRule = z.infer<typeof PatternRuleSchema>;

// Security lists only grow, so a server override can't switch off detection. It sets enabled: false instead, which the report shows.
const GROW_ONLY_LISTS = [
  'analysers.prompt-injection.rules',
  'analysers.transport-exposure.allInterfaces',
  'analysers.secret-exposure.secretNames',
  'analysers.secret-exposure.keyShapes',
  'analysers.input-injection.sinks',
] as const;

const DEFAULTS_SOURCE = 'adapt.yaml defaults';
const OVERRIDE_SOURCE = 'adapt.yaml override';

export function parseAdaptSettings(defaults: string, override?: string): AdaptSettings {
  const rawDefaults = parseYaml(defaults, DEFAULTS_SOURCE);
  const settings = parseAdaptInput(AdaptSettingsSchema, rawDefaults, DEFAULTS_SOURCE);
  const rawOverride = override === undefined ? undefined : parseYaml(override, OVERRIDE_SOURCE);
  if (rawOverride === undefined || rawOverride === null) return settings;
  return parseAdaptInput(AdaptSettingsSchema, merge(rawDefaults, rawOverride, []), OVERRIDE_SOURCE);
}

function parseYaml(text: string, source: string): unknown {
  try {
    return parse(text);
  } catch (error) {
    throw new InvalidAdaptInput(source, errorReason(error), { cause: error });
  }
}

function merge(defaults: unknown, override: unknown, path: readonly string[]): unknown {
  if (override === undefined) return defaults;
  if (isRecord(defaults) && isRecord(override)) {
    const merged: Record<string, unknown> = { ...defaults };
    for (const [key, value] of Object.entries(override)) merged[key] = merge(defaults[key], value, [...path, key]);
    return merged;
  }
  if (isList(defaults) && isList(override) && isGrowOnly(path)) {
    const seen = new Set(defaults.map((item) => canonicalJson(item)));
    return [...defaults, ...override.filter((item) => !seen.has(canonicalJson(item)))];
  }
  return override;
}

const isGrowOnly = (path: readonly string[]): boolean => (GROW_ONLY_LISTS as readonly string[]).includes(path.join('.'));

const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
