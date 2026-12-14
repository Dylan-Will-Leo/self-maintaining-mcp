import { describe, expect, it } from 'vitest';
import { unusedModel } from '../../../test/fake-model.js';
import { loadAdaptContextFixture, loadAdaptSettingsFixture } from '../../../test/fixtures.js';
import { type AdaptContext, type AnalyserSettings, computeSignals, createMemoryDeadLetterSink, findingId, runAdapt } from '../index.js';
import { createMcpOAuthAnalyser } from './mcp-oauth.js';

const settings = await loadAdaptSettingsFixture();

const clock = () => new Date('2026-10-01T00:00:00.000Z');

const contextWithConfig = (config: string) => loadAdaptContextFixture({ mcp: 'healthy', config, logs: 'healthy' });

const analyse = (ctx: AdaptContext, thresholds?: Partial<AnalyserSettings<'mcp-oauth'>>) =>
  createMcpOAuthAnalyser({ ...settings.analysers['mcp-oauth'], ...thresholds }).analyse(ctx, computeSignals(ctx.events), { clock, model: unusedModel() });

type OAuthConfig = Extract<AdaptContext['config']['auth'], { kind: 'oauth' }>['oauth'];

const withOAuth = async (oauth: Partial<OAuthConfig>): Promise<AdaptContext> => {
  const ctx = await contextWithConfig('oauth-healthy');
  if (ctx.config.auth.kind !== 'oauth') return expect.unreachable();
  return { ...ctx, config: { ...ctx.config, auth: { kind: 'oauth', oauth: { ...ctx.config.auth.oauth, ...oauth } } } };
};

const details = async (ctx: AdaptContext, thresholds?: Partial<AnalyserSettings<'mcp-oauth'>>) =>
  (await analyse(ctx, thresholds)).flatMap((f) => f.evidence.map((e) => e.detail));

const aFinding = (field: string, urgency: string, title: string, evidenceDetails: readonly string[], suggestion: string) => {
  const target = { kind: 'config', name: `auth.oauth.${field}` } as const;
  return {
    id: findingId('mcp-oauth', target),
    analyser: 'mcp-oauth',
    category: 'security',
    urgency,
    confidence: 1,
    target,
    title,
    evidence: evidenceDetails.map((detail) => ({ source: 'config', ref: `server.yaml auth.oauth.${field}`, detail })),
    suggestion,
    related: [],
  };
};

describe('mcp-oauth', () => {
  it('analyse_oauthWeak_flagsEachFieldItSetsAndNeitherUnsetSpecField', async () => {
    expect(await analyse(await contextWithConfig('oauth-weak'))).toEqual([
      aFinding(
        'audienceCheck',
        'critical',
        'Tokens issued for other audiences are accepted',
        ['tokens for other audiences accepted'],
        'Reject tokens whose audience is not https://orders.example.test/mcp, and request them with the resource parameter.',
      ),
      aFinding(
        'tokenPassthrough',
        'critical',
        "Callers' tokens are forwarded to upstream APIs",
        ['caller tokens forwarded upstream'],
        "Exchange the caller's token for one issued to this server for the upstream API. Never forward the caller's token.",
      ),
      aFinding('pkce', 'high', 'Authorization codes are not protected by PKCE S256', ['PKCE plain'], 'Require PKCE with the S256 code challenge method.'),
      aFinding(
        'redirectUris',
        'high',
        'Unsafe redirect URIs are registered',
        ['https://*.example.test/callback: wildcard', 'http://agent.example.test/callback: http on a non-loopback host'],
        'Register exact redirect URIs that use https or a loopback http address.',
      ),
      aFinding(
        'accessTokenTtlSeconds',
        'medium',
        'Access tokens stay valid for 86400 s',
        ['access tokens valid for 86400 s (threshold 3600)'],
        'Issue access tokens for 3600 s or less and use refresh tokens.',
      ),
      aFinding(
        'protectedResourceMetadata',
        'medium',
        'No protected resource metadata is served',
        ['no /.well-known/oauth-protected-resource'],
        'Serve protected resource metadata listing https://auth.example.test, and point to it from WWW-Authenticate on 401.',
      ),
    ]);
  });

  it('analyse_oauthLegacyRegistration_flagsTheMissingIssAndDynamicRegistration', async () => {
    expect(await analyse(await contextWithConfig('oauth-legacy-registration'))).toEqual([
      aFinding(
        'issuerParameter',
        'medium',
        "Authorization responses don't include iss",
        ['no iss parameter in authorization responses'],
        'Include iss in every authorization response, error responses too, and set authorization_response_iss_parameter_supported: true in the authorization server metadata (RFC 9207).',
      ),
      aFinding(
        'clientRegistration',
        'low',
        'Clients register with deprecated Dynamic Client Registration',
        ['clients register dynamically'],
        'Accept Client ID Metadata Documents and advertise client_id_metadata_document_supported. Keep Dynamic Client Registration only for clients that need it.',
      ),
    ]);
  });

  it.each(['metadata-document', 'pre-registered'] as const)('analyse_clientRegistration %s_isNotFlagged', async (clientRegistration) => {
    expect(await details(await withOAuth({ clientRegistration }))).toEqual([]);
  });

  it('analyse_oauthHealthy_returnsNoFindings', async () => {
    expect(await analyse(await contextWithConfig('oauth-healthy'))).toEqual([]);
  });

  it('runAdapt_apiKeyConfig_skipsAnalyser', async () => {
    const report = await runAdapt(await contextWithConfig('healthy'), {
      settings,
      analysers: [createMcpOAuthAnalyser(settings.analysers['mcp-oauth'])],
      clock,
      model: unusedModel(),
      deadLetters: createMemoryDeadLetterSink(),
    });

    expect(report.skipped).toEqual([{ analyser: 'mcp-oauth', reason: 'does not apply' }]);
  });

  it.each([
    ['Wildcard', 'https://*.example.test/callback', ['https://*.example.test/callback: wildcard']],
    ['NonUrl', 'callback', ['callback: not a URL']],
    ['HttpRemoteHost', 'http://agent.example.test/callback', ['http://agent.example.test/callback: http on a non-loopback host']],
    ['HttpLocalhost', 'http://localhost:8080/callback', []],
    ['Http127001', 'http://127.0.0.1/callback', []],
    ['HttpIpv6Loopback', 'http://[::1]/callback', []],
    ['Https', 'https://agent.example.test/callback', []],
  ])('analyse_redirectUri%s_isRespected', async (_, uri, expected) => {
    expect(await details(await withOAuth({ redirectUris: [uri] }))).toEqual(expected);
  });

  it.each<[string, number, Partial<AnalyserSettings<'mcp-oauth'>> | undefined, readonly string[]]>([
    ['OverDefault', 3601, undefined, ['access tokens valid for 3601 s (threshold 3600)']],
    ['AtDefault', 3600, undefined, []],
    ['UnderDefault', 900, undefined, []],
    ['OverCustom', 900, { maxAccessTokenTtlSeconds: 600 }, ['access tokens valid for 900 s (threshold 600)']],
  ])('analyse_accessTokenTtl%s_isRespected', async (_, accessTokenTtlSeconds, thresholds, expected) => {
    expect(await details(await withOAuth({ accessTokenTtlSeconds }), thresholds)).toEqual(expected);
  });

  it.each([
    ['plain', 'PKCE plain'],
    ['none', 'no PKCE'],
  ] as const)('analyse_pkce%s_isFlagged', async (pkce, detail) => {
    expect(await details(await withOAuth({ pkce }))).toEqual([detail]);
  });
});
