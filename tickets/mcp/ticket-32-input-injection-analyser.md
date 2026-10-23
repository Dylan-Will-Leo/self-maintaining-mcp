# `input-injection` analyser

Branch: `feature/adapt-phase-3--input-injection-analyser`, from `feature/adapt-phase-3--usage-anomaly-analyser`. Phase 3, ticket 32 of 33. Depends on [model step](../archive/mcp/ticket-23-model-step.md). Stacked on [`usage-anomaly`](../archive/mcp/ticket-31-usage-anomaly-analyser.md) because their plan rows are adjacent.

## What is the problem we are trying to solve?

A tool argument comes from the model, so anyone who can steer the agent controls it. `export_orders` in `mcp/injectable-tool` builds `tar -czf exports/${filename}.tar.gz orders.json` from an unvalidated `filename`. A `filename` of `x; rm -rf ~` runs a second command.

## Who is impacted?

The machine hosting the server and the data on it.

## Why it's important or urgent?

Command injection, path traversal and SSRF through a tool are remote code execution or data theft.

## What is the proposed solution?

Flag tool handlers that put an argument into a shell command, SQL query, file path or URL without validating it, by rules and by the model.

## Technical approach

- `src/mcp/analysers/input-injection.ts` exports `createInputInjectionAnalyser()`. Category `security`. `appliesTo`: `ctx.source` is set.
- Rules over `ctx.source`, inside a `registerTool` handler, one finding per tool:
  - A template literal interpolates a handler parameter, and its text is shaped like a sink:
    - shell: starts with a command word, or contains `|`, `&&` or `;`;
    - SQL: `SELECT`, `INSERT`, `UPDATE` or `DELETE`;
    - path: `/` or a file extension next to the interpolation;
    - URL: `http://` or `https://`.
  - And the parameter's zod schema has no `.regex`, `.enum`, `.max` or `z.enum`.
  - `urgency` `critical`, `confidence` `0.8`.
  - Evidence `source`, ref `fixtures/mcp/injectable-tool/server.ts:115`: `filename reaches a shell command unvalidated`.
  - Suggestion: constrain the argument in the input schema, for example `z.string().regex(/^[\w-]+$/)`, and pass it as an argument, not inside a command string.
- In `mcp/healthy` the only interpolations are error messages, so the rules stay silent.
- Model step:
  - Gets each tool handler's source and the rule findings.
  - Flags arguments that reach a sink through another function or variable, which the rules can't follow.
  - `targets()` is the tools in `tools/list`. A `source` ref must be a line in `ctx.source`.
- Fixtures:
  - `input-injection-valid.json` confirms `export_orders` as shell injection.
  - `input-injection-malformed.json` cites a line past the end of `server.ts`.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `mcp/injectable-tool` with source gives a `critical` rule finding for `export_orders`, plus the fixture's model finding
- [ ] `mcp/healthy` with source gives no rule findings, and with an empty model response no findings at all
- [ ] Each sink shape is covered alone (`it.each`), and a parameter constrained with `.regex` isn't flagged
- [ ] Typecheck, lint and tests pass
- [ ] `input-injection` row in `plans/MCP/OVERVIEW.md` names the rules
