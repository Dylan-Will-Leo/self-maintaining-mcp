import { z } from 'zod';
import { HttpMethodSchema } from './http-method.js';
import { TimestampSchema } from '../shared/index.js';

export const COLLECTOR_NAMES = ['spec-source', 'sandbox-probe', 'production-probe', 'gateway-logs'] as const;

export const CollectorNameSchema = z.enum(COLLECTOR_NAMES);

const SCALAR_TYPES = ['string', 'integer', 'number', 'boolean', 'null'] as const;

export type ResponseShape =
  | { readonly type: 'object'; readonly properties: Readonly<Record<string, ResponseShape>> }
  | { readonly type: 'array'; readonly items?: ResponseShape | undefined }
  | { readonly type: (typeof SCALAR_TYPES)[number] };

// Strict objects with no value field: a shape can describe a response but never carry its data.
export const ResponseShapeSchema: z.ZodType<ResponseShape> = z.lazy(() =>
  z.union([
    z.strictObject({ type: z.literal('object'), properties: z.record(z.string(), ResponseShapeSchema).readonly() }).readonly(),
    z.strictObject({ type: z.literal('array'), items: ResponseShapeSchema.optional() }).readonly(),
    z.strictObject({ type: z.enum(SCALAR_TYPES) }).readonly(),
  ]),
);

const OnTheHourSchema = TimestampSchema.refine((value) => Date.parse(value) % 3_600_000 === 0, {
  message: 'must be the start of an hour',
});

const SpecObservationSchema = z.strictObject({
  kind: z.literal('spec'),
  collector: z.literal('spec-source'),
  collectedAt: TimestampSchema,
  origin: z.enum(['ci', 'url']),
  ref: z.string().min(1),
  spec: z.string().min(1),
});

const ProbeObservationSchema = z.strictObject({
  kind: z.literal('probe'),
  collector: z.enum(['sandbox-probe', 'production-probe']),
  collectedAt: TimestampSchema,
  operation: z.string().min(1),
  status: z.int().min(0).max(599),
  durationMs: z.number().nonnegative(),
  headers: z
    .strictObject({
      contentType: z.string().min(1).optional(),
      deprecation: z.string().min(1).optional(),
      etag: z.string().min(1).optional(),
      sunset: z.string().min(1).optional(),
    })
    .readonly(),
  shape: ResponseShapeSchema.optional(),
});

const TrafficObservationSchema = z.strictObject({
  kind: z.literal('traffic'),
  collector: z.literal('gateway-logs'),
  hour: OnTheHourSchema,
  method: HttpMethodSchema,
  path: z.string().startsWith('/'),
  operation: z.string().min(1).optional(),
  status: z.int().min(100).max(599),
  count: z.int().positive(),
  p95Ms: z.number().nonnegative(),
});

export const ObservationSchema = z
  .discriminatedUnion('kind', [SpecObservationSchema, ProbeObservationSchema, TrafficObservationSchema])
  .readonly();

export type CollectorName = z.infer<typeof CollectorNameSchema>;
export type Observation = z.infer<typeof ObservationSchema>;
export type SpecObservation = Extract<Observation, { kind: 'spec' }>;
export type ProbeObservation = Extract<Observation, { kind: 'probe' }>;
export type TrafficObservation = Extract<Observation, { kind: 'traffic' }>;
