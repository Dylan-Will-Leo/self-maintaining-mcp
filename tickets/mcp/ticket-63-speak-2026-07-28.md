# List tools from a 2026-07-28 server, and apply session rules by version

Branch: `feature/speak-2026-07-28`, from `main`. Step 5 of the [MCP spec 2026-07-28 plan](../../plans/MCP/SPEC-2026-07-28.md). **Blocked** until an `@modelcontextprotocol/sdk` release speaks 2026-07-28.

## What is the problem we are trying to solve?

The process tool lister connects with the MCP SDK, which sends `initialize` with 2025-11-25 and refuses newer versions. 2026-07-28 removes `initialize` altogether. A server that speaks only 2026-07-28 fails `adapt` and `factory` with `ToolListFailed`. Once such servers exist, `transport-exposure`'s session check would also flag a server that has no sessions.

## Who is impacted?

Maintainers of servers built on the 2026-07-28 spec: today none, since no SDK release supports it.

## Why it's important or urgent?

Not urgent until the SDK supports 2026-07-28. Check each SDK release; `npm run rules:watch` already reports the spec version.

## What is the proposed solution?

Upgrade the SDK. The tool lister then reports which protocol version it spoke to the server. Rules that apply only to older versions skip newer servers.

## Technical approach

- Upgrade `@modelcontextprotocol/sdk` to the first release with 2026-07-28 in `SUPPORTED_PROTOCOL_VERSIONS`.
- `ToolLister.listTools` returns `{ tools, protocolVersion }`. Change its callers in `MCP`, `CODE-FACTORY` and `PIPELINE`.
- `AdaptContext.protocolVersion`. `transport-exposure`'s `sessionAuth` check runs only when it is 2025-11-25 or earlier.
- A fixture server on 2026-07-28 under `fixtures/mcp/`, listed through `fixtures/mcp/stdio.ts`.

## Definition of done

- [ ] Tests written first (TDD) and passing: the 2026-07-28 fixture lists its tools; `sessionAuth: session-id` on a 2026-07-28 server gives no finding, and on a 2025-11-25 server still does
- [ ] Every existing tool lister and adapt test passes
- [ ] Typecheck, lint, build and the area tests pass
- [ ] MCP and CODE-FACTORY `ToolLister` contracts and the spec plan updated
