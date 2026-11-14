---
name: ticket
description: Write tickets for self-maintaining-mcp following the project ticket format. Use when the user asks to write, draft or document a ticket.
user_invocable: true
---

# Ticket Writer

Write tickets for self-maintaining-mcp. Gather context from the user through conversation, then produce the ticket in markdown and store it under `tickets/`.

Tickets follow the `docs` skill for wording: clear, concise, consistent names, no overexplaining.

## Ticket Format

Use the following sections. **Only include a section if there is meaningful content for it.** Omit sections that would be empty or speculative.

### What is the problem we are trying to solve?

Clear, concise description of the problem or need. State the current behavior vs expected behavior for bugs, or the gap/opportunity for features (e.g. "the pipeline doesn't detect a removed endpoint in an upstream API spec").

### How to reproduce?

Step-by-step reproduction instructions. Include:
- Prerequisites (Node version, OS, which fixture under `fixtures/` or real MCP/API, config, network/cache state)
- Numbered steps to trigger the issue (exact command, MCP tool call or HTTP request)
- Expected vs actual result (output, exit code, JSON-RPC response, log snippet)

### Who is impacted?

Identify affected users (e.g. MCP server maintainers, AI agents calling the MCP server, API consumers, CI users). Mention scale if known.

### Why it's important or urgent?

Business justification, security implications, user-trust impact (false positives/negatives, broken tools), plan milestones driving priority.

### Signals

Evidence supporting the ticket: GitHub issues, user feedback, CI failures, error logs, failing MCP tool calls, upstream API changelogs, rate-limit errors, bad or malformed model outputs, OpenRouter cost reports.

### What is the proposed solution?

High-level description of the recommended approach. Keep it non-technical and focus on what changes from the user's perspective (new tool, new command/flag, changed behavior).

### Technical approach

Implementation details:
- Areas, modules or files to modify (`API`, `MCP`, `PIPELINE`; see `plans/`)
- Architecture decisions and contract changes (tool schemas, types, data formats)
- Config or data/schema considerations
- External integration points (upstream APIs, MCP SDK, LangChain, OpenRouter, GitHub)
- LLM usage: which step calls a model, model ID (config key), structured output schema, expected cost per run
- Risks or trade-offs (rate limits, precision, model cost/availability, breaking changes for MCP clients)

### Definition of done

Checklist of completion criteria. Always include:
- [ ] Tests written first (TDD) and passing for new or changed behavior
- [ ] New behavior covered against `fixtures/`, including a test showing clean/unchanged input is *not* flagged
- [ ] Typecheck, lint and the relevant tests pass
- [ ] Any affected plan or doc updated
- [ ] Any other relevant acceptance criteria

## Optional sections (use when they earn their place)

### Out of scope
A short bullet list of what this ticket explicitly does NOT touch. It pays for itself when the work brushes up against adjacent systems and a reviewer might reasonably ask "why didn't you also fix X?". Each bullet names the thing and gives the one-line reason it's deferred or unrelated.

### Comparison table
When the ticket introduces a feature that's a subset or variant of an existing flow, a 3–6 row markdown table comparing the two on the meaningful axes (inputs, what runs, output, exit behavior) heads off a lot of reviewer questions. Don't add one for trivial deltas, only when the two flows would otherwise be confused.

## Instructions

1. Ask the user about the problem they want to solve if it isn't already clear.
2. Use your knowledge of the codebase, `README.md` and `plans/` to fill in technical details when possible.
3. Output the ticket in markdown.
4. Omit sections with no content rather than leaving them empty.
5. When the implementation is already done (the user is documenting after the fact), pre-tick the DoD checkboxes with `[x]` and reference the actual file/function/test names rather than hypothetical ones. Concrete names age better than placeholders.
6. Suggest a branch name for the work: `feature/<short-description>` (or `fix/…`, `chore/…`), kebab-case. If the ticket is a sub-feature of an epic, use `feature/<epic>--<short-description>`, branched from `epic/<epic>` (see `## Git` in `.claude/CLAUDE.md`). One ticket is one branch and one commit, so size a ticket to fit one commit.
7. Store a new ticket under `tickets/<area>/ticket-<slug>.md` so it's committed to the repo and available to the team and future sessions (e.g. `tickets/mcp/ticket-tool-schema-diff.md`, `tickets/api/ticket-spec-loader.md`, `tickets/pipeline/ticket-regen-on-change.md`). Area folder names are lowercase and match the `plans/` areas.

## Working a ticket

- **Tick as you go.** Tick each definition of done item (`- [ ]` → `- [x]`) in the ticket file as soon as it's met. Don't save the ticking for the end.
- **Only move off a ticket when every item is ticked.** If an item can't be met yet, for example it needs CI to run, leave it unticked, keep the ticket in `tickets/<area>/`, and tell the user what's blocking it.
- **Archive when done.** Once every item is ticked, `git mv` the ticket to `tickets/archive/<area>/ticket-<slug>.md`. Fix the relative links in it, and the links to it from plans and other tickets. The move goes in the ticket's commit.
- **The commit message carries the context.** The body lists what a reviewer should know: deviations from the ticket, decisions taken, risks and follow-ups. Keep it to short bullets.
