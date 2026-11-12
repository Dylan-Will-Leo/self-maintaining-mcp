import { z } from 'zod';

const PROBE_TAG = /^[A-Za-z0-9._-]+$/;
const ENV_NAME = /^[A-Z][A-Z0-9_]*$/;
const DOTTED_PATH = /^[A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)*$/;

// Plain http is only for fixtures and local runs, so a probe key never crosses the network unencrypted.
const isAllowedUrl = (value: string): boolean => {
  if (!URL.canParse(value)) return false;
  const { protocol, hostname } = new URL(value);
  return protocol === 'https:' || (protocol === 'http:' && (hostname === 'localhost' || hostname.endsWith('.test')));
};

const ProbeUrlSchema = z.url().refine(isAllowedUrl, { message: 'must be https, or http on localhost or a .test host' });

const ProbeKeyEnvSchema = z.string().regex(ENV_NAME, 'must be an environment variable name, such as ORDERS_PROBE_KEY');

const FieldPathSchema = z.string().regex(DOTTED_PATH, 'must be a dotted path, such as request.method');

const GatewayFieldMapSchema = z
  .strictObject({
    ts: FieldPathSchema,
    method: FieldPathSchema,
    path: FieldPathSchema,
    status: FieldPathSchema,
    durationMs: FieldPathSchema,
    probe: FieldPathSchema.optional(),
  })
  .readonly();

export const ApiSourceConfigSchema = z
  .strictObject({
    probeTag: z.string().regex(PROBE_TAG, 'must be a header-safe token, such as self-maintaining-mcp'),
    spec: z.strictObject({ url: ProbeUrlSchema.optional() }).readonly().optional(),
    sandbox: z
      .strictObject({ baseUrl: ProbeUrlSchema, probeKeyEnv: ProbeKeyEnvSchema, maxCallsPerRun: z.int().positive() })
      .readonly()
      .optional(),
    production: z
      .strictObject({
        baseUrl: ProbeUrlSchema,
        probeKeyEnv: ProbeKeyEnvSchema,
        operations: z.array(z.string().min(1)).min(1).readonly(),
        dailyBudget: z.int().positive(),
      })
      .readonly()
      .optional(),
    gateway: z.strictObject({ fields: GatewayFieldMapSchema }).readonly().optional(),
  })
  .readonly();

export type ApiSourceConfig = z.infer<typeof ApiSourceConfigSchema>;
export type GatewayFieldMap = z.infer<typeof GatewayFieldMapSchema>;
