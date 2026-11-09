# `tool-performance` specialist

Branch: `feature/code-factory--tool-performance-specialist`, from `epic/code-factory`. Ticket 9 of 17. Depends on [review loop and budget](../archive/code-factory/ticket-07-review-loop-and-budget.md).

## What is the problem we are trying to solve?

`tool-performance` and `overused-tools` find slow, timing-out and over-called tools, but nothing fixes them. Their fixes are a specific kind of change: pagination, caching, batching and timeouts.

## Who is impacted?

Agents waiting on slow tools, and maintainers paying for repeated calls.

## What is the proposed solution?

A specialist that changes tool handlers to page, cache, batch or fail fast, guided by its two playbooks.

## Technical approach

- `memory/agents/tool-performance/SKILL.md`, `skills/tool-performance.md` and `skills/overused-tools.md`:
  - Prefer pagination over raising timeouts.
  - Cache only read tools (`readOnlyHint: true`), and only for the scope the finding shows, such as one session.
  - Never change what a tool returns, only how much and how often.
- Report fixtures:
  - `fixtures/reports/slow-tool.json`: `mcp/healthy`, `config/healthy`, `logs/slow-tool`.
  - `fixtures/reports/overused-tool.json`: the same with `logs/overused-tool`.
- Both analysers read only usage logs, so their findings are **exempt from the rerun check** (see [ticket 6](../archive/code-factory/ticket-06-tool-design-end-to-end.md)). The tester's new test is the proof: a page limit is enforced, or a repeated call within a session hits the cache.
- Fixture responses: `llm/tool-performance-change-*.json`.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `slow-tool.json` gives one commit that pages or bounds `list_orders`, with a test, and the PR marks it "to be confirmed by the next adapt run"
- [ ] `overused-tool.json` gives one commit that caches or batches `get_order`, with a test
- [ ] No commit changes a tool's output schema
- [ ] Every file under `memory/agents/tool-performance/` parses
- [ ] Typecheck, lint and tests pass
- [ ] The specialists table in `plans/CODE-FACTORY/OVERVIEW.md` still matches
