---
name: mcp-oauth
version: 1
description: How to fix mcp-oauth findings, which flag an OAuth MCP server whose tokens, PKCE, redirect URIs, metadata, iss parameter or client registration fall short of the MCP authorization spec.
---

# mcp-oauth

An `mcp-oauth` finding names one key under `auth.oauth` in `server.yaml`. Its evidence has `source: config` and `ref: server.yaml auth.oauth.<key>`. `server.yaml` describes what the server and its authorization server do: change the code or the authorization server's settings first, then the field in the same change.

| Target | Fix | Where |
|---|---|---|
| `auth.oauth.audienceCheck` | Reject a token whose audience isn't `auth.oauth.resource`, then set `audienceCheck: true` | The server's token check |
| `auth.oauth.tokenPassthrough` | Exchange the caller's token for one issued to this server for the upstream API, then set `tokenPassthrough: false` | The server's upstream calls |
| `auth.oauth.pkce` | Require PKCE with `S256`, then set `pkce: S256` | The authorization server |
| `auth.oauth.redirectUris` | Replace each flagged URI with an exact `https` URI, or a loopback `http` one | The client registrations |
| `auth.oauth.accessTokenTtlSeconds` | Lower the access token lifetime to the threshold the finding names or less, then lower the field | The authorization server |
| `auth.oauth.protectedResourceMetadata` | Serve `/.well-known/oauth-protected-resource` listing `authorizationServers`, point to it from `WWW-Authenticate` on 401, then set `protectedResourceMetadata: true` | The server |
| `auth.oauth.issuerParameter` | Include `iss` in every authorization response, error responses too, advertise `authorization_response_iss_parameter_supported: true`, then set `issuerParameter: true` | The authorization server |
| `auth.oauth.clientRegistration` | Accept Client ID Metadata Documents and advertise `client_id_metadata_document_supported`, then set `clientRegistration: metadata-document` | The authorization server |

## The authorization server

- Many servers use a hosted authorization server. When its code or settings aren't in the repo, end with **Needs a person**, naming the setting to change. Changing `server.yaml` alone hides the finding without fixing it.

## Tokens

- The tester's test sends a token for another audience, or checks the upstream request carries no caller token, and expects it refused.
- Say in your change that clients holding tokens for another audience stop working once merged.

## Redirect URIs

- Use only URIs the repo itself names for the clients. When it names no replacement for a wildcard, end with **Needs a person**.

## Client registration

- Dynamic Client Registration is deprecated as of MCP spec 2026-07-28, not removed. Keep it for clients that need it, and say so in your change, rather than turning it off.

## Don't

- Flip a field without the change it describes.
- Remove the `auth` block, change `kind`, or raise `accessTokenTtlSeconds`.
- Write a client secret or token, even a fake one.
