# `input-injection` analyser

Branch: `feature/adapt-phase-3--input-injection-analyser`, from `feature/adapt-phase-3--usage-anomaly-analyser`. Phase 3, ticket 31 of 32. Depends on [model in `runAdapt`](ticket-23-model-in-run-adapt.md). Stacked on [`usage-anomaly`](ticket-30-usage-anomaly-analyser.md) because their plan rows are adjacent.

## What is the problem we are trying to solve?

A tool argument comes from the model, so anyone who can steer the agent controls it. `export_orders` in `mcp/injectable-tool` builds `tar -czf exports/${filename}.tar.gz orders.json` from an unvalidated `filename`. A `filename` of `x; rm -rf ~` runs a second command.

## Who is impacted?

The machine hosting the server and the data on it.

## Why it's important or urgent?

Command injection, path traversal and SSRF through a tool are remote code execution or data theft.

## What is the proposed solution?

Flag tool handlers that put an argument into a shell command, SQL query, file path or URL without validating it.

## Technical approach

- `src/mcp/analysers/input-injection.ts` exports `createInputInjectionAnalyser()`. Category `security`. `appliesTo`: `ctx.source` is set.
- Candidate rules over `ctx.source`, inside a `registerTool` handler:
  - A template literal interpolates a handler parameter, and its text is shaped like a sink:
    - shell: starts with a command word, or contains `|`, `&&` or `;`;
    - SQL: `SELECT`, `INSERT`, `UPDATE` or `DELETE`;
    - path: `/` or a file extension next to the interpolation;
    - URL: `http://` or `https://`.
  - And the parameter's zod schema has no `.regex`, `.enum`, `.max` or `z.enum`.
- In `mcp/healthy` the only interpolations are error messages, so it stays silent.
- The model gets each candidate's handler source. It returns `{ sinks: { tool, line, kind: 'shell' | 'sql' | 'path' | 'url', reason }[] }`. It classifies and words the finding, and can't drop it. `tool` and `line` must match a candidate.
- One finding per tool:

  | Field | Value |
  |---|---|
  | `target` | `{ kind: 'tool', name }` |
  | `urgency` | `critical` |
  | `confidence` | `0.8` |
  | `evidence` | `source`, ref `fixtures/mcp/injectable-tool/server.ts:115`: `filename reaches a shell command unvalidated` |
  | `suggestion` | Constrain the argument in the input schema, for example `z.string().regex(/^[\w-]+$/)`, and pass it as an argument, not inside a command string |

- Fixtures: `input-injection-valid.json` classifies `export_orders` as `shell`. `input-injection-malformed.json` returns a line that wasn't a candidate.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `mcp/injectable-tool` with source gives exactly one `critical` finding, for `export_orders`
- [ ] `mcp/healthy` with source gives no candidates and makes no model call
- [ ] Each sink shape is covered alone (`it.each`), and a parameter constrained with `.regex` isn't a candidate
- [ ] Typecheck, lint and tests pass
- [ ] `input-injection` row in `plans/MCP/OVERVIEW.md` names the candidate rules

## Out of scope

- Arguments that reach a sink through another function or variable: needs data-flow analysis with the TypeScript compiler, later ticket.
