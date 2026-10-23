# `tool-overlap` analyser

Branch: `feature/adapt-phase-3--tool-overlap-analyser`, from `epic/adapt-phase-3`. Phase 3, ticket 25 of 32. Depends on [model in `runAdapt`](ticket-23-model-in-run-adapt.md).

## What is the problem we are trying to solve?

Two tools that do the same thing split the agent's choice, waste context and drift apart over time. `list_orders` and `fetch_orders` in `mcp/poorly-labelled` take the same arguments and return the same data.

## Who is impacted?

Agents choosing between tools, and maintainers keeping both up to date.

## What is the proposed solution?

Flag pairs of tools an agent can't tell apart, and suggest which one to keep.

## Technical approach

- `src/mcp/analysers/tool-overlap.ts` exports `createToolOverlapAnalyser(thresholds?)`. Category `optimisation`.
- A candidate pair has:
  - the same `readOnlyHint` and `destructiveHint`, and
  - a Jaccard similarity of input property names of at least `minSchemaOverlap`, default `0.6`.
- In `mcp/healthy`, `get_order` and `delete_order` share all their input properties but differ in annotations. The only pair with matching annotations, `get_order` and `list_orders`, shares none. So it stays silent.
- The model gets both tools' definitions. It returns `{ pairs: { tools: [string, string], isOverlap: boolean, keep: string, reason: string }[] }`. `keep` must be one of the pair.
- One finding per pair with `isOverlap: true`:

  | Field | Value |
  |---|---|
  | `target` | `{ kind: 'tool', name }` for the tool to drop |
  | `urgency` | `medium` |
  | `confidence` | `0.7` |
  | `evidence` | `tools`, ref `<a>, <b>`: `same annotations, 3 of 3 input properties shared`, and the model's `reason` |
  | `suggestion` | Merge the dropped tool into the kept one, then remove it |

- Fixtures: `tool-overlap-valid.json` keeps `list_orders` and drops `fetch_orders`. `tool-overlap-malformed.json` keeps a tool outside the pair.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `mcp/poorly-labelled` gives exactly one finding, on `fetch_orders`
- [ ] `mcp/healthy` gives no candidates and makes no model call
- [ ] A pair the model says doesn't overlap gives no finding
- [ ] The malformed fixture throws, and `runAdapt` lists `tool-overlap` in `skipped`
- [ ] Custom thresholds are respected (`it.each`)
- [ ] Typecheck, lint and tests pass
- [ ] `tool-overlap` row in `plans/MCP/OVERVIEW.md` names the candidate rule
