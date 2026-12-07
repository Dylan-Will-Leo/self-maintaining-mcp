import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  FindingSchema,
  InvalidAdaptInput,
  parseAdaptInput,
  PermissionFileSchema,
  ServerConfigSchema,
  ToolSnapshotSchema,
  UsageEventSchema,
} from './index.js';

const aUsageEvent = () => ({
  ts: '2026-09-01T10:00:00.000Z',
  userId: 'alice',
  sessionId: 'session-1',
  tool: 'get_order',
  argsHash: 'a'.repeat(64),
  durationMs: 42,
  outcome: 'ok',
  outputBytes: 120,
});

const aPermissionFile = () => ({
  grants: [{ userId: 'alice', scopes: ['tools:get_order'], expires: '2026-12-31T00:00:00Z' }],
});

const aServerConfig = () => ({
  name: 'orders',
  transport: 'http',
  http: { host: '127.0.0.1', allowedOrigins: ['https://agent.example.test'], sessionAuth: 'per-request' },
  auth: { kind: 'api-key', keysInQuery: false, maxKeyAgeDays: 90 },
  rateLimit: { perUserPerMinute: 60 },
});

const anOAuthServerConfig = () => ({
  ...aServerConfig(),
  auth: {
    kind: 'oauth',
    oauth: {
      resource: 'https://orders.example.test/mcp',
      authorizationServers: ['https://auth.example.test'],
      protectedResourceMetadata: true,
      audienceCheck: true,
      tokenPassthrough: false,
      pkce: 'S256',
      redirectUris: ['http://127.0.0.1/callback'],
      accessTokenTtlSeconds: 900,
    },
  },
});

const withOAuth = (oauth: Record<string, unknown>) => {
  const config = anOAuthServerConfig();
  return { ...config, auth: { ...config.auth, oauth: { ...config.auth.oauth, ...oauth } } };
};

const aToolSnapshot = () => ({
  approvedAt: '2026-08-15T00:00:00Z',
  tools: [{ name: 'get_order', description: 'Get one order by id.', inputSchema: { type: 'object' } }],
});

const aFinding = () => ({
  id: 'f-1',
  analyser: 'dangerous-permissions',
  category: 'security',
  urgency: 'high',
  confidence: 0.9,
  target: { kind: 'grant', name: 'support-bot' },
  title: 'Scope `tools:*` gives a read-only bot access to `delete_order`.',
  evidence: [{ source: 'permissions', ref: 'grants[1].scopes', detail: '["tools:*"]' }],
  suggestion: 'Replace `tools:*` with `tools:get_order` and `tools:list_orders`.',
  method: 'rules',
  related: [],
});

const without = (value: Record<string, unknown>, key: string) =>
  Object.fromEntries(Object.entries(value).filter(([k]) => k !== key));

type Case = { schema: z.ZodType; valid: () => Record<string, unknown> };

const cases: Record<string, Case> = {
  UsageEventSchema: { schema: UsageEventSchema, valid: aUsageEvent },
  UsageEventWithOutputFlags: { schema: UsageEventSchema, valid: () => ({ ...aUsageEvent(), outputFlags: ['tag-block'] }) },
  UsageEventWith200CharClientName: { schema: UsageEventSchema, valid: () => ({ ...aUsageEvent(), clientName: 'x'.repeat(200) }) },
  UsageEventWith200EmojiClientName: { schema: UsageEventSchema, valid: () => ({ ...aUsageEvent(), clientName: '\u{1F600}'.repeat(200) }) },
  PermissionFileSchema: { schema: PermissionFileSchema, valid: aPermissionFile },
  ServerConfigSchema: { schema: ServerConfigSchema, valid: aServerConfig },
  OAuthServerConfigSchema: { schema: ServerConfigSchema, valid: anOAuthServerConfig },
  ToolSnapshotSchema: { schema: ToolSnapshotSchema, valid: aToolSnapshot },
  FindingSchema: { schema: FindingSchema, valid: aFinding },
};

const invalid: [string, string, (valid: Record<string, unknown>) => unknown][] = [
  ['UsageEventSchema', 'missing field', (v) => without(v, 'userId')],
  ['UsageEventSchema', 'wrong enum', (v) => ({ ...v, outcome: 'maybe' })],
  ['UsageEventSchema', 'bad timestamp', (v) => ({ ...v, ts: '1 September 2026' })],
  ['UsageEventSchema', 'non-UTC timestamp', (v) => ({ ...v, ts: '2026-09-01T10:00:00+02:00' })],
  ['UsageEventSchema', 'negative duration', (v) => ({ ...v, durationMs: -1 })],
  ['UsageEventSchema', 'empty output flags', (v) => ({ ...v, outputFlags: [] })],
  ['UsageEventSchema', 'empty output flag id', (v) => ({ ...v, outputFlags: [''] })],
  ['UsageEventSchema', 'client name over 200 characters', (v) => ({ ...v, clientName: 'x'.repeat(201) })],
  ['PermissionFileSchema', 'missing field', () => ({ grants: [{ scopes: ['tools:get_order'] }] })],
  ['PermissionFileSchema', 'bad timestamp', () => ({ grants: [{ userId: 'alice', scopes: [], expires: 'soon' }] })],
  ['ServerConfigSchema', 'missing field', (v) => without(v, 'name')],
  ['ServerConfigSchema', 'wrong enum', (v) => ({ ...v, transport: 'websocket' })],
  ['ServerConfigSchema', 'http transport without http block', (v) => without(v, 'http')],
  ['ToolSnapshotSchema', 'missing field', (v) => without(v, 'tools')],
  ['ToolSnapshotSchema', 'bad timestamp', (v) => ({ ...v, approvedAt: 'yesterday' })],
  ['FindingSchema', 'missing field', (v) => without(v, 'suggestion')],
  ['FindingSchema', 'wrong enum', (v) => ({ ...v, urgency: 'urgent' })],
  ['FindingSchema', 'unknown analyser', (v) => ({ ...v, analyser: 'vibes' })],
  ['FindingSchema', 'unknown method', (v) => ({ ...v, method: 'vibes' })],
  ['FindingSchema', 'confidence above 1', (v) => ({ ...v, confidence: 1.01 })],
  ['FindingSchema', 'confidence below 0', (v) => ({ ...v, confidence: -0.1 })],
];

describe('adapt input schemas', () => {
  it.each(Object.entries(cases))('parseAdaptInput_valid%s_returnsParsedValue', (_, { schema, valid }) => {
    expect(parseAdaptInput(schema, valid(), 'test')).toEqual(valid());
  });

  it.each(invalid)('parseAdaptInput_%s_%s_throwsInvalidAdaptInput', (name, _, mutate) => {
    const { schema, valid } = cases[name] ?? expect.unreachable();

    expect(() => parseAdaptInput(schema, mutate(valid()), 'test')).toThrow(InvalidAdaptInput);
  });

  it('parseAdaptInput_invalidInput_namesSourceInMessage', () => {
    expect(() => parseAdaptInput(UsageEventSchema, {}, 'logs/healthy.jsonl')).toThrow(/^logs\/healthy\.jsonl: /);
  });

  it.each<[string, unknown, readonly PropertyKey[]]>([
    ['oauthOnStdio', { ...without(anOAuthServerConfig(), 'http'), transport: 'stdio' }, ['auth']],
    ['httpWithoutSessionAuth', { ...anOAuthServerConfig(), http: { host: '127.0.0.1', allowedOrigins: ['https://agent.example.test'] } }, ['http', 'sessionAuth']],
    ['unknownSessionAuth', { ...anOAuthServerConfig(), http: { host: '127.0.0.1', allowedOrigins: ['https://agent.example.test'], sessionAuth: 'cookie' } }, ['http', 'sessionAuth']],
    ['unknownPkce', withOAuth({ pkce: 'S512' }), ['auth', 'oauth', 'pkce']],
    ['emptyAuthorizationServers', withOAuth({ authorizationServers: [] }), ['auth', 'oauth', 'authorizationServers']],
    ['nonUrlResource', withOAuth({ resource: 'orders' }), ['auth', 'oauth', 'resource']],
    ['unknownOAuthKey', withOAuth({ clientSecret: 'fake-secret' }), ['auth', 'oauth']],
  ])('parse_%s_rejectsWithKeyPath', (_, input, path) => {
    const result = ServerConfigSchema.safeParse(input);

    expect(result.error?.issues.map((issue) => issue.path)).toEqual([path]);
  });
});
