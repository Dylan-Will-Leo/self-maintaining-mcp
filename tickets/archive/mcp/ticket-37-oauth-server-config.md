# OAuth server config and fixtures

Branch: `feature/adapt-phase-4--oauth-server-config`, from `epic/adapt-phase-4`. Phase 4, ticket 37. No dependencies.

## What is the problem we are trying to solve?

`ServerConfigSchema` accepts only `auth.kind: 'api-key'`, so a server that uses OAuth can't be described in `server.yaml` and the adapt agent can't run on it. `mcp-oauth` (ticket 38) needs an `OAuthConfig` to check and fixtures to check it against.

## Who is impacted?

MCP server maintainers whose server uses OAuth, and whoever builds `mcp-oauth`.

## What is the proposed solution?

`server.yaml` can describe an OAuth server: the resource it protects, its authorization servers, and the settings the MCP authorization spec cares about. Two new config fixtures show a compliant OAuth server and a weak one.

## Technical approach

- `src/mcp/server-config.ts`: add `OAuthAuthSchema` and make `auth` a discriminated union on `kind`:

  ```ts
  type OAuthConfig = {
    resource: string;                   // canonical URI of this server, the token audience. https URL
    authorizationServers: string[];     // issuer URLs, at least one. https URLs
    protectedResourceMetadata: boolean; // serves /.well-known/oauth-protected-resource (RFC 9728)
    audienceCheck: boolean;             // rejects tokens not issued for resource (RFC 8707)
    tokenPassthrough: boolean;          // forwards the caller's token to upstream APIs
    pkce: 'S256' | 'plain' | 'none';    // code challenge method the authorization server requires
    redirectUris: string[];             // registered client redirect URIs, at least one
    accessTokenTtlSeconds: number;      // positive integer
  };
  type ServerConfig['auth'] =
    | { kind: 'api-key'; keysInQuery: boolean; maxKeyAgeDays?: number }
    | { kind: 'oauth'; oauth: OAuthConfig };
  ```

- Strict objects, as for `api-key`. A refine rejects `oauth` on a `stdio` server: the MCP authorization spec covers HTTP only, and stdio servers take credentials from the environment.
- `redirectUris` are plain strings, not validated as URLs, so `mcp-oauth` can report a malformed or wildcard one instead of the config failing to load.
- `api-keys` (`src/mcp/analysers/api-keys.ts`): `appliesTo` becomes `ctx.config.auth.kind === 'api-key'`, and `analyse` narrows on `kind`.
- Fixtures, copies of `config/healthy` with only `server.yaml` `auth` changed:
  - `config/oauth-healthy`: `resource: https://orders.example.test/mcp`, one authorization server `https://auth.example.test`, metadata on, audience check on, no passthrough, `pkce: S256`, `redirectUris: [http://127.0.0.1/callback, https://agent.example.test/callback]`, `accessTokenTtlSeconds: 900`.
  - `config/oauth-weak`: every weakness `mcp-oauth` checks: metadata off, audience check off, passthrough on, `pkce: plain`, `redirectUris: [https://*.example.test/callback, http://agent.example.test/callback]`, `accessTokenTtlSeconds: 86400`.
- Add both to `fixtures/README.md` and to the `diffFromHealthy` table in `test/problem-fixtures.test.ts` (`server.auth` only).

## Definition of done

- [x] Tests written first (TDD) and passing for new or changed behavior
- [x] `config/oauth-healthy` and `config/oauth-weak` load through `loadConfigFixture` and differ from `config/healthy` in `server.auth` only
- [x] `ServerConfigSchema` rejects, with the key path: `oauth` on a `stdio` server, an unknown `pkce` value, an empty `authorizationServers`, a non-URL `resource`, an unknown key under `auth.oauth` (`it.each`)
- [x] `api-keys` is skipped with reason `does not apply` on `config/oauth-healthy`, and its findings on `config/weak-api-keys` are unchanged
- [x] Every existing test passes with no expected value changed
- [x] Typecheck, lint and tests pass
- [x] `plans/MCP/OVERVIEW.md` `## Types` defines `OAuthConfig`, and the `ServerConfig` comment no longer says `api-key` only

## Out of scope

- OAuth in `withUsage`: its `authenticate` already takes any bearer string, so a token verifier is a hosting concern, not an adapt agent one.
- Fetching live metadata from the authorization server: the adapt agent reads config only.
