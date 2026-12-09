import { findingId } from '../../shared/index.js';
import type { AnalyserSettings } from '../adapt-settings.js';
import type { Analyser } from '../analyser.js';
import type { RuleFinding } from '../finding.js';

type OAuthField = 'audienceCheck' | 'tokenPassthrough' | 'pkce' | 'redirectUris' | 'accessTokenTtlSeconds' | 'protectedResourceMetadata' | 'issuerParameter' | 'clientRegistration';

type Gap = {
  readonly field: OAuthField;
  readonly urgency: RuleFinding['urgency'];
  readonly title: string;
  readonly details: readonly string[];
  readonly suggestion: string;
};

// URL keeps the brackets on an IPv6 hostname.
const LOOPBACK_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '[::1]'];

export function createMcpOAuthAnalyser({
  maxAccessTokenTtlSeconds,
  audienceUrgency,
  passthroughUrgency,
  pkceUrgency,
  redirectUriUrgency,
  tokenTtlUrgency,
  metadataUrgency,
  issuerUrgency,
  registrationUrgency,
  confidence,
}: AnalyserSettings<'mcp-oauth'>): Analyser {
  return {
    name: 'mcp-oauth',
    category: 'security',
    appliesTo: (ctx) => ctx.config.auth.kind === 'oauth',
    analyse: (ctx) => {
      const { auth } = ctx.config;
      if (auth.kind !== 'oauth') return Promise.resolve([]);
      const { oauth } = auth;
      const gaps: Gap[] = [];
      if (!oauth.audienceCheck) {
        gaps.push({
          field: 'audienceCheck',
          urgency: audienceUrgency,
          title: 'Tokens issued for other audiences are accepted',
          details: ['tokens for other audiences accepted'],
          suggestion: `Reject tokens whose audience is not ${oauth.resource}, and request them with the resource parameter.`,
        });
      }
      if (oauth.tokenPassthrough) {
        gaps.push({
          field: 'tokenPassthrough',
          urgency: passthroughUrgency,
          title: "Callers' tokens are forwarded to upstream APIs",
          details: ['caller tokens forwarded upstream'],
          suggestion: "Exchange the caller's token for one issued to this server for the upstream API. Never forward the caller's token.",
        });
      }
      if (oauth.pkce !== 'S256') {
        gaps.push({
          field: 'pkce',
          urgency: pkceUrgency,
          title: 'Authorization codes are not protected by PKCE S256',
          details: [oauth.pkce === 'plain' ? 'PKCE plain' : 'no PKCE'],
          suggestion: 'Require PKCE with the S256 code challenge method.',
        });
      }
      const badRedirectUris = oauth.redirectUris.flatMap((uri) => {
        const problem = redirectUriProblem(uri);
        return problem === undefined ? [] : [`${uri}: ${problem}`];
      });
      if (badRedirectUris.length > 0) {
        gaps.push({
          field: 'redirectUris',
          urgency: redirectUriUrgency,
          title: 'Unsafe redirect URIs are registered',
          details: badRedirectUris,
          suggestion: 'Register exact redirect URIs that use https or a loopback http address.',
        });
      }
      if (oauth.accessTokenTtlSeconds > maxAccessTokenTtlSeconds) {
        gaps.push({
          field: 'accessTokenTtlSeconds',
          urgency: tokenTtlUrgency,
          title: `Access tokens stay valid for ${oauth.accessTokenTtlSeconds} s`,
          details: [`access tokens valid for ${oauth.accessTokenTtlSeconds} s (threshold ${maxAccessTokenTtlSeconds})`],
          suggestion: `Issue access tokens for ${maxAccessTokenTtlSeconds} s or less and use refresh tokens.`,
        });
      }
      if (!oauth.protectedResourceMetadata) {
        gaps.push({
          field: 'protectedResourceMetadata',
          urgency: metadataUrgency,
          title: 'No protected resource metadata is served',
          details: ['no /.well-known/oauth-protected-resource'],
          suggestion: `Serve protected resource metadata listing ${oauth.authorizationServers.join(', ')}, and point to it from WWW-Authenticate on 401.`,
        });
      }
      if (oauth.issuerParameter === false) {
        gaps.push({
          field: 'issuerParameter',
          urgency: issuerUrgency,
          title: "Authorization responses don't include iss",
          details: ['no iss parameter in authorization responses'],
          suggestion: 'Include iss in every authorization response, error responses too, and set authorization_response_iss_parameter_supported: true in the authorization server metadata (RFC 9207).',
        });
      }
      if (oauth.clientRegistration === 'dynamic') {
        gaps.push({
          field: 'clientRegistration',
          urgency: registrationUrgency,
          title: 'Clients register with deprecated Dynamic Client Registration',
          details: ['clients register dynamically'],
          suggestion: 'Accept Client ID Metadata Documents and advertise client_id_metadata_document_supported. Keep Dynamic Client Registration only for clients that need it.',
        });
      }
      return Promise.resolve(gaps.map((gap) => toFinding(gap, confidence)));
    },
  };
}

function redirectUriProblem(uri: string): string | undefined {
  if (uri.includes('*')) return 'wildcard';
  if (!URL.canParse(uri)) return 'not a URL';
  const { protocol, hostname } = new URL(uri);
  if (protocol === 'http:' && !LOOPBACK_HOSTS.includes(hostname)) return 'http on a non-loopback host';
  return undefined;
}

function toFinding({ field, urgency, title, details, suggestion }: Gap, confidence: number): RuleFinding {
  const target = { kind: 'config', name: `auth.oauth.${field}` } as const;
  return {
    id: findingId('mcp-oauth', target),
    analyser: 'mcp-oauth',
    category: 'security',
    urgency,
    confidence,
    target,
    title,
    evidence: details.map((detail) => ({ source: 'config', ref: `server.yaml auth.oauth.${field}`, detail })),
    suggestion,
    related: [],
  };
}
