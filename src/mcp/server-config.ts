import { z } from 'zod';

const ApiKeyAuthSchema = z.strictObject({
  kind: z.literal('api-key'),
  keysInQuery: z.boolean(),
  maxKeyAgeDays: z.int().positive().optional(),
});

export const ServerConfigSchema = z
  .strictObject({
    name: z.string().min(1),
    transport: z.enum(['stdio', 'http']),
    http: z
      .strictObject({
        host: z.string().min(1),
        allowedOrigins: z.array(z.string().min(1)).readonly(),
      })
      .readonly()
      .optional(),
    auth: ApiKeyAuthSchema.readonly(),
    rateLimit: z.strictObject({ perUserPerMinute: z.int().positive() }).readonly().optional(),
  })
  .refine((config) => config.transport !== 'http' || config.http !== undefined, {
    message: 'an http transport needs an http block',
    path: ['http'],
  })
  .readonly();

export type ServerConfig = z.infer<typeof ServerConfigSchema>;
