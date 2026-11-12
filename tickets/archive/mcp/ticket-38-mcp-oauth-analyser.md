# `mcp-oauth` analyser

Branch: `feature/adapt-phase-4--mcp-oauth-analyser`, from `feature/adapt-phase-4--oauth-server-config` until ticket 37 merges into `epic/adapt-phase-4`. Phase 4, ticket 38. Depends on ticket 37.

## What is the problem we are trying to solve?

An OAuth MCP server can break the MCP authorization spec in ways that let a stolen or misdirected token in:

- Without an audience check, a token issued for another service works here (confused deputy).
- Token passthrough forwards the caller's token upstream, so the upstream API can't tell who really called and the server's own checks are skipped.
- Without PKCE `S256`, an intercepted authorization code can be redeemed.
- A wildcard or non-local `http` redirect URI lets an attacker receive the code.
- Long-lived access tokens stay useful long after they leak.
- Without protected resource metadata, clients can't discover the authorization server.

Nothing flags any of these today.

## Who is impacted?

MCP server maintainers hosting an OAuth server, and every caller whose token can be misused.

## Why it's important or urgent?

Audience check and token passthrough are `MUST`s in the MCP authorization spec, and breaking either is an auth bypass. It's the last analyser in the plan's table not yet built.

## What is the proposed solution?

Flag OAuth settings in `server.yaml` that break the MCP authorization spec, one finding per setting.

## Technical approach

- `src/mcp/analysers/mcp-oauth.ts` exports `createMcpOAuthAnalyser(settings: AnalyserSettings<'mcp-oauth'>)`. Category `security`, rules only. `appliesTo`: `ctx.config.auth.kind === 'oauth'`.
- One finding per setting, target `{ kind: 'config', name: 'auth.oauth.<field>' }`, evidence source `config`, ref `server.yaml auth.oauth.<field>`, confidence `1`:

  | Rule | Field | Urgency | Evidence detail |
  |---|---|---|---|
  | `audienceCheck: false` | `audienceCheck` | `critical` | `tokens for other audiences accepted` |
  | `tokenPassthrough: true` | `tokenPassthrough` | `critical` | `caller tokens forwarded upstream` |
  | `pkce` is `plain` or `none` | `pkce` | `high` | `PKCE plain` or `no PKCE` |
  | A redirect URI contains `*`, isn't a URL, or is `http` on a host other than `localhost`, `127.0.0.1` or `[::1]` | `redirectUris` | `high` | One evidence line per bad URI: `https://*.example.test/callback: wildcard` |
  | `accessTokenTtlSeconds` over the `maxAccessTokenTtlSeconds` threshold, default `3600` | `accessTokenTtlSeconds` | `medium` | `access tokens valid for 86400 s (threshold 3600)` |
  | `protectedResourceMetadata: false` | `protectedResourceMetadata` | `medium` | `no /.well-known/oauth-protected-resource` |

- Suggestions, at most three sentences each:
  - Audience: reject tokens whose audience isn't `resource`, and request them with the `resource` parameter.
  - Passthrough: exchange the caller's token for one issued to this server for the upstream API, never forward it.
  - PKCE: require `S256`.
  - Redirect URIs: register exact URIs, `https` or a loopback `http` address.
  - Token lifetime: issue access tokens for an hour or less and use refresh tokens.
  - Metadata: serve protected resource metadata listing `authorizationServers`, and point to it from `WWW-Authenticate` on `401`.
- Register it in `src/mcp/analysers/index.ts` as `phase4Analysers()`. `defaultAnalysers()` picks it up in ticket 39.
- `maxAccessTokenTtlSeconds`, each urgency and the confidence go in a new `analysers.mcp-oauth` section of `config/adapt.yaml` and `AdaptSettingsSchema`, not in the analyser. `mcp-oauth` is a security analyser: add it to `SECURITY_SETTINGS`, `maxAccessTokenTtlSeconds` to the strictness table as `lower`, and its urgency keys as `more urgent`.

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] `config/oauth-weak` gives exactly six findings, one per field, with the urgencies above
- [x] `config/oauth-healthy` gives no findings
- [x] An `api-key` config is skipped with reason `does not apply`
- [x] Each redirect URI case is covered: wildcard, non-URL, `http` on a remote host, and `http` on `localhost`, `127.0.0.1` and `[::1]` not flagged (`it.each`)
- [x] Token lifetime at, over and under the threshold, and a custom threshold, are covered (`it.each`)
- [x] `pkce` `plain` and `none` are covered (`it.each`)
- [x] Typecheck, lint and tests pass
- [x] `mcp-oauth` row in `plans/MCP/OVERVIEW.md` matches the rules built

## Out of scope

- A model step: every rule is a config check with no judgement to add.
- Checking the authorization server itself, such as its metadata or `code_challenge_methods_supported`: the adapt agent reads config only, never the network.
- Scopes in tokens versus grants in the permission file: the permission file already decides tool access, and `dangerous-permissions` checks it.
