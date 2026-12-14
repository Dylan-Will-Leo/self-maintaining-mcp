# `mcp-oauth` checks client registration and the `iss` parameter

Branch: `feature/adapt-phase-6--mcp-oauth-registration-and-iss`, from `epic/adapt-phase-6`. Step 2 of the [MCP spec 2026-07-28 plan](../../../plans/MCP/SPEC-2026-07-28.md).

## What is the problem we are trying to solve?

The 2026-07-28 spec changes two things an MCP server's OAuth setup controls:

- Authorization servers SHOULD include the `iss` parameter in authorization responses, so clients can catch mix-up attacks.
- Dynamic Client Registration is deprecated in favour of Client ID Metadata Documents.

`server.yaml` has no field for either, so `mcp-oauth` can't check them.

## Who is impacted?

Maintainers of OAuth MCP servers, and the clients that connect to them.

## What is the proposed solution?

Two optional fields in `server.yaml` `auth.oauth`, each with a check:

| Field | Values | Finding |
|---|---|---|
| `issuerParameter` | `true`, `false` | `false`: medium, "Authorization responses don't include `iss`" |
| `clientRegistration` | `metadata-document`, `pre-registered`, `dynamic` | `dynamic`: low, "Clients register with deprecated Dynamic Client Registration" |

An unset field gives no finding.

## Technical approach

- `OAuthAuthSchema` in `src/mcp/server-config.ts` gains both fields, optional.
- `src/mcp/analysers/mcp-oauth.ts` gains the two exposures, with urgencies and confidences in `config/adapt.yaml` and directions in the strictness table.
- `config/oauth-healthy` sets `issuerParameter: true` and `clientRegistration: metadata-document`. A new `config/oauth-legacy-registration` sets `false` and `dynamic`.
- `mcp-oauth` routes to `access-control`, which has no skill for it yet. Add `memory/agents/access-control/skills/mcp-oauth.md`, covering every `mcp-oauth` rule, the two new ones included.
- Provenance: cite `MCP spec 2026-07-28, authorization` and keep RFC 9700, which covers mix-up attacks. RFC 9207, which defines `iss` in authorization responses, is added.
- Settings: `issuerUrgency: medium` and `registrationUrgency: low`, both `more urgent` in the strictness table.
- `oauth-weak` is unchanged: it sets neither field, so its exact-findings test shows an unset field gives no finding.

## Definition of done

- [x] Tests written first (TDD) and passing: each new finding on `oauth-legacy-registration`; `oauth-healthy` and an unset field give none
- [x] Every existing `server.yaml` fixture still parses
- [x] Report fixtures regenerated, if any change: none changed
- [x] Typecheck, lint and the relevant tests pass
- [x] MCP `## Types` `ServerConfig`, the `mcp-oauth` row and the spec plan updated
