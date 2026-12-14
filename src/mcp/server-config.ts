import { z } from 'zod';

const ApiKeyAuthSchema = z
  .strictObject({
    kind: z.literal('api-key'),
    keysInQuery: z.boolean(),
    maxKeyAgeDays: z.int().positive().optional(),
  })
  .readonly();

const httpsUrl = z.url({ protocol: /^https$/ });

const OAuthAuthSchema = z
  .strictObject({
    kind: z.literal('oauth'),
    oauth: z
      .strictObject({
        resource: httpsUrl,
        authorizationServers: z.array(httpsUrl).min(1).readonly(),
        protectedResourceMetadata: z.boolean(),
        audienceCheck: z.boolean(),
        tokenPassthrough: z.boolean(),
        pkce: z.enum(['S256', 'plain', 'none']),
        redirectUris: z.array(z.string().min(1)).min(1).readonly(),
        accessTokenTtlSeconds: z.int().positive(),
        issuerParameter: z.boolean().optional(),  // unset: unknown, no finding
        clientRegistration: z.enum(['metadata-document', 'pre-registered', 'dynamic']).optional(),
      })
      .readonly(),
  })
  .readonly();

export const ServerConfigSchema = z
  .strictObject({
    name: z.string().min(1),
    transport: z.enum(['stdio', 'http']),
    http: z
      .strictObject({
        host: z.string().min(1),
        allowedOrigins: z.array(z.string().min(1)).readonly(),
        // per-request: every request is authenticated. session-id: the session is trusted after initialize, which the MCP spec forbids.
        sessionAuth: z.enum(['per-request', 'session-id']),
      })
      .readonly()
      .optional(),
    auth: z.discriminatedUnion('kind', [ApiKeyAuthSchema, OAuthAuthSchema]),
    rateLimit: z.strictObject({ perUserPerMinute: z.int().positive() }).readonly().optional(),
  })
  .refine((config) => config.transport !== 'http' || config.http !== undefined, {
    message: 'an http transport needs an http block',
    path: ['http'],
  })
  .refine((config) => config.transport !== 'stdio' || config.auth.kind !== 'oauth', {
    message: 'oauth needs an http transport',
    path: ['auth'],
  })
  .readonly();

export type ServerConfig = z.infer<typeof ServerConfigSchema>;
