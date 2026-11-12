# `access-control` specialist

Branch: `feature/code-factory--access-control-specialist`, from `epic/code-factory`. Ticket 10 of 17. Depends on [review loop and budget](../archive/code-factory/ticket-07-review-loop-and-budget.md).

## What is the problem we are trying to solve?

The permission and auth analysers find expired, broad and unused grants, weak API key settings, an exposed transport and a missing rate limit. Most fixes are edits to `permissions.yaml` and `server.yaml`, which are easy to get subtly wrong: a narrowed grant that removes a tool someone still uses breaks them.

## Who is impacted?

MCP server maintainers, and every user whose grant changes.

## Why it's important or urgent?

These are security findings, several `high` or `critical`.

## What is the proposed solution?

A specialist that edits the permission file, the server config and `withUsage` wiring, never granting more than the logs show is used.

## Technical approach

- `memory/agents/access-control/SKILL.md`, plus one skill per analyser: `expired-permissions`, `dangerous-permissions`, `unused-permissions`, `api-keys`, `middleware-audit`, `transport-exposure`.
  - Narrow a grant only to the tools the evidence shows the user calls.
  - Remove an expired grant rather than extending it.
  - Never add a wildcard scope.
  - Bind to `127.0.0.1` and set `allowedOrigins` explicitly.
- Report fixtures, one per config fixture with `mcp/healthy` and `logs/healthy`:
  - `expired-grant`, `wildcard-grant`, `unused-grant`, `weak-api-keys`, `exposed-transport`, `no-rate-limit`.
- These findings carry `permissions` or `config` evidence, so the rerun check applies, except `middleware-audit`'s bypass finding, which is logs-only.
- `mcp-oauth` gets no skill yet: it has no analyser until `MCP` step 10.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] Each config report fixture gives one commit, and rerunning `runAdapt` with the changed config no longer reports its finding (`it.each`)
- [ ] The `wildcard-grant` fix grants `support-bot` exactly `tools:get_order` and `tools:list_orders`
- [ ] No commit adds `tools:*` or extends an expiry
- [ ] Every file under `memory/agents/access-control/` parses
- [ ] Typecheck, lint and tests pass
- [ ] The specialists table in `plans/CODE-FACTORY/OVERVIEW.md` still matches
