---
name: docs
description: Write or edit plans and any doc in self-maintaining-mcp (plans/, tickets/, README, CLAUDE.md) so they are clear, concise and consistent. Use when writing or updating a plan or doc.
user_invocable: true
---

# Docs Writer

Every doc in the repo follows these rules: plans, tickets, `README.md`, `.claude/` files.

## Principles

- **Short wins.** One idea per sentence. Cut any sentence the reader wouldn't miss.
- **Don't overexplain.** State the decision, not the journey to it. History belongs in git and PRs.
- **Human readable.** Plain words, active voice, present tense. No marketing tone.
- **Concrete.** Name real files, types, tools and commands. No "various", "etc.", "and so on".
- **Consistent.** Same concept, same word, in every doc and in the code. Don't vary terms for style.

## Layout

```
plans/
  OVERVIEW.md            # whole project: goal, areas, how they connect
  <AREA>/OVERVIEW.md     # one area: API, MCP, PIPELINE
  <AREA>/<TOPIC>.md      # one topic within an area, if OVERVIEW gets long
tickets/<area>/ticket-<slug>.md   # see the ticket skill
```

- Area folders in `plans/` are `UPPERCASE`. Doc files are `UPPERCASE.md` in `plans/`, `kebab-case.md` elsewhere.
- One topic per file. Link instead of repeating: `see [MCP contracts](../MCP/OVERVIEW.md#contracts)`.
- Each fact lives in one place. If it's in the code, link to the code.

## Plan Template

Use these sections, in this order. Omit a section that would be empty.

```md
# <Area or Topic>

<One or two sentences: what this is and why it exists.>

## Goal
- <Outcome, measurable when possible>

## Scope
- In: <...>
- Out: <...> — <one-line reason>

## Contracts
<See Contract Format below.>

## Steps
1. <Verb-first step> — <done-when>

## Open questions
- <Question> — <owner or next step>
```

## Contract Format

A contract is anything another area or a user depends on: an MCP tool, an API endpoint, a function exported across areas, a file format. Document each one the same way:

```md
### `diff_spec`
Compares two API specs and lists breaking changes.

| | |
|---|---|
| Input | `{ before: Spec, after: Spec }` |
| Output | `{ changes: Change[] }` |
| Errors | `InvalidSpec` — input fails schema validation |
| Side effects | None |
```

- Name in backticks, exactly as in code.
- One-line description, verb first.
- Types are TypeScript, using names defined once in the area's `OVERVIEW.md` (`## Types`).
- Errors are named and each gets one line. "None" is explicit, never left blank.
- A model call is a side effect: `LLM call — model from config.<key>, via OpenRouter`.

## Naming

- Use the terms from `plans/OVERVIEW.md` `## Glossary`. Add a term there before using a new one.
- Code names in docs match the code exactly: `kebab-case.ts` files, `PascalCase` types, `camelCase` functions, `snake_case` MCP tools.
- Headings: sentence case, no trailing punctuation. Areas always uppercase: `API`, `MCP`, `PIPELINE`.

## Formatting

- Bullets over paragraphs for lists of facts. Tables for anything compared on the same axes.
- Code blocks for commands, paths and types. Inline backticks for names.
- No emojis, no bold for decoration. Bold only for a rule the reader must not miss.
- No TODO placeholders in committed docs. Use `## Open questions` instead.

## Instructions

1. Read `plans/OVERVIEW.md` and the relevant area `OVERVIEW.md` before writing, to reuse existing terms and avoid duplicating facts.
2. Write or update the doc using the template and rules above.
3. Re-read the result and cut: repeated facts, sentences that restate a heading, explanations of the obvious.
4. If a new term or type was introduced, add it to the glossary or area `## Types`.
