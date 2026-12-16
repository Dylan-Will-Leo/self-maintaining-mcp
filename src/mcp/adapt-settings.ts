import { isDeepStrictEqual } from 'node:util';
import { parse } from 'yaml';
import { z } from 'zod';
import {
  canonicalJson,
  type Clock,
  DeadLetterOutputCharsSchema,
  errorReason,
  ModelSectionSchema,
  LabelSchema,
  RateSchema,
  SECRET_RULES_SHAPE,
  type Urgency,
  UrgencySchema,
} from '../shared/index.js';
import { InvalidAdaptInput, parseAdaptInput } from './invalid-adapt-input.js';

const count = z.int().positive();
const positive = z.number().positive();

const label = LabelSchema;

const compiles = (pattern: string, flags: string | undefined): boolean => {
  try {
    new RegExp(pattern, flags);
    return true;
  } catch {
    return false;
  }
};

// No g or y flag: a stateful regex would skip matches when reused across tool descriptions.
const patternShape = { label, pattern: z.string().min(1).max(500), flags: z.string().regex(/^[imsu]*$/).optional() };
const patternCompiles = ({ pattern, flags }: { readonly pattern: string; readonly flags?: string | undefined }) => compiles(pattern, flags);
const PATTERN_DOES_NOT_COMPILE = { message: 'pattern does not compile', path: ['pattern'] };

const PatternRuleSchema = z
  .strictObject(patternShape)
  .refine(patternCompiles, PATTERN_DOES_NOT_COMPILE)
  .transform(({ label, pattern, flags }) => ({ label, pattern: new RegExp(pattern, flags) }))
  .readonly();

// The id is recorded in usage logs as outputFlags, so it stays stable when a label changes.
const InjectionRuleSchema = z
  .strictObject({ id: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, 'must be 1 to 40 lowercase letters, digits or -'), ...patternShape })
  .refine(patternCompiles, PATTERN_DOES_NOT_COMPILE)
  .transform(({ id, label, pattern, flags }) => ({ id, label, pattern: new RegExp(pattern, flags) }))
  .readonly();

const uniqueIds = (rules: readonly { readonly id: string }[]) => new Set(rules.map((rule) => rule.id)).size === rules.length;

// Where an analyser's rules and values come from, and when a person last checked them against that source.
const ProvenanceSchema = z
  .strictObject({ basis: z.array(z.string().min(1).max(100)).min(1).readonly(), reviewed: z.iso.date() })
  .readonly();

const section = <S extends z.ZodRawShape>(shape: S) => z.strictObject({ enabled: z.boolean().default(true), ...shape, provenance: ProvenanceSchema }).readonly();

export const AdaptSettingsSchema = z
  .strictObject({
    analysers: z
      .strictObject({
        'unused-tools': section({
          minWindowDays: positive,
          confidentWindowDays: positive,
          urgency: UrgencySchema,
          confidence: RateSchema,
          shortWindowConfidence: RateSchema,
        }),
        'overused-tools': section({ minCalls: count, share: RateSchema, repeatRate: RateSchema, urgency: UrgencySchema, confidence: RateSchema }),
        'tool-naming': section({}),
        'tool-schema': section({
          readVerbs: z.array(z.string().regex(/^[A-Za-z0-9_-]{1,40}$/)).readonly(),
          maxRefDepth: count,
          urgency: UrgencySchema,
          confidence: RateSchema,
        }),
        'tool-overlap': section({}),
        'tool-shadowing': section({ maxDistance: count, minLength: count, equalUrgency: UrgencySchema, nearUrgency: UrgencySchema, confidence: RateSchema }),
        'tool-confusion': section({
          minSessions: count,
          confusedRate: RateSchema,
          highToolErrorRate: RateSchema,
          urgency: UrgencySchema,
          highToolErrorUrgency: UrgencySchema,
          confidence: RateSchema,
        }),
        'tool-performance': section({
          minCalls: count,
          p95Ms: positive,
          failureRate: RateSchema,
          highFailureRate: RateSchema,
          urgency: UrgencySchema,
          highFailureUrgency: UrgencySchema,
          confidence: RateSchema,
        }),
        'context-footprint': section({
          maxToolBytes: count,
          maxToolListBytes: count,
          maxOutputBytes: count,
          minCalls: count,
          urgency: UrgencySchema,
          confidence: RateSchema,
        }),
        'chaining-patterns': section({ chainRate: RateSchema, minSessions: count, minModelSessions: count, urgency: UrgencySchema, confidence: RateSchema }),
        'missing-tools': section({}),
        'expired-permissions': section({ urgency: UrgencySchema, confidence: RateSchema }),
        'dangerous-permissions': section({ wildcardUrgency: UrgencySchema, onlyReadsUrgency: UrgencySchema, confidence: RateSchema }),
        'unused-permissions': section({
          minWindowDays: positive,
          unusedUrgency: UrgencySchema,
          unusedConfidence: RateSchema,
          missingToolUrgency: UrgencySchema,
          missingToolConfidence: RateSchema,
        }),
        'middleware-audit': section({ noGrantUrgency: UrgencySchema, noRateLimitUrgency: UrgencySchema, confidence: RateSchema }),
        'api-keys': section({
          maxKeyAgeDays: count,
          keysInQueryUrgency: UrgencySchema,
          keyAgeUrgency: UrgencySchema,
          minClients: count,
          sharedKeyUrgency: UrgencySchema,
          confidence: RateSchema,
        }),
        'mcp-oauth': section({
          maxAccessTokenTtlSeconds: count,
          audienceUrgency: UrgencySchema,
          passthroughUrgency: UrgencySchema,
          pkceUrgency: UrgencySchema,
          redirectUriUrgency: UrgencySchema,
          tokenTtlUrgency: UrgencySchema,
          metadataUrgency: UrgencySchema,
          issuerUrgency: UrgencySchema,
          registrationUrgency: UrgencySchema,
          confidence: RateSchema,
        }),
        'rug-pull': section({ newToolUrgency: UrgencySchema, changedToolUrgency: UrgencySchema, confidence: RateSchema }),
        'prompt-injection': section({
          rules: z.array(InjectionRuleSchema).readonly().refine(uniqueIds, 'rule ids must be unique'),
          urgency: UrgencySchema,
          confidence: RateSchema,
        }),
        'transport-exposure': section({
          allInterfaces: z.array(z.string().regex(/^[0-9A-Fa-f:.]{2,45}$/, 'must be an IP address')).readonly(),
          urgency: UrgencySchema,
          sessionAuthUrgency: UrgencySchema,
          confidence: RateSchema,
        }),
        'secret-exposure': section({
          ...SECRET_RULES_SHAPE,
          urgency: UrgencySchema,
          confidence: RateSchema,
        }),
        'usage-anomaly': section({ spikeFactor: positive, minSpikeCalls: count, urgency: UrgencySchema, confidence: RateSchema }),
        'input-injection': section({ sinks: z.array(PatternRuleSchema).readonly(), urgency: UrgencySchema, confidence: RateSchema }),
      })
      .readonly(),
    model: ModelSectionSchema,
    report: z.strictObject({ deadLetterOutputChars: DeadLetterOutputCharsSchema, quotedSpanChars: count.max(200) }).readonly(),
  })
  .readonly();

export const SettingsOverrideSchema = z
  .strictObject({ key: z.string().min(1), defaultValue: z.string(), value: z.string() })
  .readonly();

export type SettingsOverride = z.infer<typeof SettingsOverrideSchema>;
export type AdaptSettings = z.infer<typeof AdaptSettingsSchema> & { readonly overrides: readonly SettingsOverride[] };
export type AnalyserSettings<N extends keyof AdaptSettings['analysers']> = AdaptSettings['analysers'][N];
export type PatternRule = z.infer<typeof PatternRuleSchema>;
export type InjectionRule = z.infer<typeof InjectionRuleSchema>;
export type Provenance = z.infer<typeof ProvenanceSchema>;

type AnalyserSection = keyof AdaptSettings['analysers'];

export const SECURITY_SETTINGS = [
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
] as const satisfies readonly AnalyserSection[];

// The adapt agent audits the server, so a server's override may only make security checks stricter.
// A security key missing from this table can't be overridden at all.
type Direction = 'lower' | 'higher' | 'more urgent' | 'grows';

const STRICTER: ReadonlyMap<string, Direction> = new Map(
  Object.entries({
    minWindowDays: 'lower',
    maxKeyAgeDays: 'lower',
    minClients: 'lower',
    maxAccessTokenTtlSeconds: 'lower',
    minSecretLength: 'lower',
    spikeFactor: 'lower',
    minSpikeCalls: 'lower',
    confidence: 'higher',
    unusedConfidence: 'higher',
    missingToolConfidence: 'higher',
    urgency: 'more urgent',
    wildcardUrgency: 'more urgent',
    onlyReadsUrgency: 'more urgent',
    unusedUrgency: 'more urgent',
    missingToolUrgency: 'more urgent',
    noGrantUrgency: 'more urgent',
    noRateLimitUrgency: 'more urgent',
    keysInQueryUrgency: 'more urgent',
    keyAgeUrgency: 'more urgent',
    sharedKeyUrgency: 'more urgent',
    audienceUrgency: 'more urgent',
    passthroughUrgency: 'more urgent',
    pkceUrgency: 'more urgent',
    redirectUriUrgency: 'more urgent',
    tokenTtlUrgency: 'more urgent',
    metadataUrgency: 'more urgent',
    issuerUrgency: 'more urgent',
    registrationUrgency: 'more urgent',
    newToolUrgency: 'more urgent',
    sessionAuthUrgency: 'more urgent',
    changedToolUrgency: 'more urgent',
    allInterfaces: 'grows',
    secretNames: 'grows',
    keyShapes: 'grows',
  } as const),
);

const GROW_ONLY_LISTS = ['allInterfaces', 'secretNames', 'keyShapes'] as const;
const DEFAULTS_ONLY_KEYS: ReadonlyMap<string, string> = new Map([
  ['rules', 'patterns can only be added in config/adapt.yaml'],
  ['sinks', 'patterns can only be added in config/adapt.yaml'],
  ['provenance', 'can only be set in config/adapt.yaml'],
]);
const DEFAULTS_ONLY_SECTIONS = ['model', 'report'] as const;

const DEFAULTS_SOURCE = 'adapt.yaml defaults';
const OVERRIDE_SOURCE = 'adapt.yaml override';

export function parseAdaptSettings(defaults: string, override?: string): AdaptSettings {
  const rawDefaults = parseYaml(defaults, DEFAULTS_SOURCE);
  const base = parseAdaptInput(AdaptSettingsSchema, rawDefaults, DEFAULTS_SOURCE);
  const rawOverride = override === undefined ? undefined : parseYaml(override, OVERRIDE_SOURCE);
  if (rawOverride === undefined || rawOverride === null) return { ...base, overrides: [] };

  rejectDefaultsOnly(rawOverride);
  const merged = parseAdaptInput(AdaptSettingsSchema, merge(rawDefaults, rawOverride, []), OVERRIDE_SOURCE);
  const overrides = Object.entries(base.analysers).flatMap(([name, before]) => changedKeys(name, before, merged));
  for (const change of overrides) rejectLooser(change);
  return {
    ...merged,
    overrides: overrides.map(({ name, key, before, after }) => ({
      key: `analysers.${name}.${key}`,
      defaultValue: canonicalJson(before),
      value: canonicalJson(after),
    })),
  };
}

function parseYaml(text: string, source: string): unknown {
  try {
    return parse(text);
  } catch (error) {
    throw new InvalidAdaptInput(source, errorReason(error), { cause: error });
  }
}

const invalidOverride = (path: string, detail: string) => new InvalidAdaptInput(OVERRIDE_SOURCE, `${path}: ${detail}`);

function rejectDefaultsOnly(override: unknown): void {
  if (!isRecord(override)) return;
  for (const name of DEFAULTS_ONLY_SECTIONS) {
    if (name in override) throw invalidOverride(name, 'can only be set in config/adapt.yaml');
  }
  const analysers = override['analysers'];
  if (!isRecord(analysers)) return;
  for (const [name, overrideSection] of Object.entries(analysers)) {
    for (const [key, detail] of DEFAULTS_ONLY_KEYS) {
      if (isRecord(overrideSection) && key in overrideSection) throw invalidOverride(`analysers["${name}"].${key}`, detail);
    }
  }
}

type Change = { readonly name: string; readonly key: string; readonly before: unknown; readonly after: unknown };

function changedKeys(name: string, before: object, merged: z.infer<typeof AdaptSettingsSchema>): Change[] {
  const after = new Map<string, unknown>(Object.entries(new Map<string, object>(Object.entries(merged.analysers)).get(name) ?? {}));
  const fields: [string, unknown][] = Object.entries(before);
  return fields.flatMap(([key, value]) => (isDeepStrictEqual(value, after.get(key)) ? [] : [{ name, key, before: value, after: after.get(key) }]));
}

function rejectLooser({ name, key, before, after }: Change): void {
  if (!(SECURITY_SETTINGS as readonly string[]).includes(name)) return;
  const path = `analysers["${name}"].${key}`;
  if (key === 'enabled') throw invalidOverride(path, 'a security analyser can only be disabled in config/adapt.yaml');
  const direction = STRICTER.get(key);
  const isStricter =
    direction === 'grows' ||
    (direction === 'lower' && typeof before === 'number' && typeof after === 'number' && after < before) ||
    (direction === 'higher' && typeof before === 'number' && typeof after === 'number' && after > before) ||
    (direction === 'more urgent' && isUrgency(before) && isUrgency(after) && urgencyRank(after) < urgencyRank(before));
  if (isStricter) return;
  const detail =
    direction === undefined ? "can't be overridden" : `can only be ${direction === 'lower' ? 'lowered' : 'raised'} from ${String(before)}`;
  throw invalidOverride(path, detail);
}

const isUrgency = (value: unknown): value is Urgency => UrgencySchema.safeParse(value).success;

const urgencyRank = (urgency: Urgency): number => UrgencySchema.options.indexOf(urgency);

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

const isGrowOnly = (path: readonly string[]): boolean =>
  path.length === 3 && (SECURITY_SETTINGS as readonly string[]).includes(path[1] ?? '') && (GROW_ONLY_LISTS as readonly string[]).includes(path[2] ?? '');

const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export type StaleRule = { readonly analyser: string; readonly reviewed: string; readonly ageDays: number };

const DAY_MS = 24 * 60 * 60 * 1000;

/** The analyser sections last reviewed more than `maxAgeDays` ago, oldest first. */
export function listStaleRules(settings: { readonly analysers: Readonly<Record<string, { readonly provenance: Provenance }>> }, clock: Clock, maxAgeDays: number): StaleRule[] {
  const now = clock().getTime();
  return Object.entries(settings.analysers)
    .map(([analyser, { provenance }]) => ({ analyser, reviewed: provenance.reviewed, ageDays: Math.floor((now - Date.parse(provenance.reviewed)) / DAY_MS) }))
    .filter(({ ageDays }) => ageDays > maxAgeDays)
    .sort((a, b) => b.ageDays - a.ageDays);
}
