# `secret-exposure` analyser

Branch: `feature/adapt-phase-2--secret-exposure-analyser`, from `epic/adapt-phase-2`. Phase 2, ticket 20 of 21. No dependencies.

## What is the problem we are trying to solve?

A key hard-coded in server source is visible to anyone with the repo, and stays in git history after it's removed. Teams shipping MCP servers quickly do this, and it's the cheapest leak to catch.

## Who is impacted?

MCP server maintainers and whoever owns the leaked key.

## Why it's important or urgent?

A leaked secret is exploitable now: `critical` in the plan.

## What is the proposed solution?

Scan the server source for hard-coded secrets and report where they are, without repeating the secret.

## Technical approach

- `src/mcp/analysers/secret-exposure.ts` exports `createSecretExposureAnalyser()`. Category `security`, so it receives `ctx.source`. `appliesTo`: `ctx.source` is set and not empty.
- Rules, per line of each `SourceFile`:

  | Rule | Example |
  |---|---|
  | A string literal of 16 or more characters assigned to a name matching `key`, `secret`, `token` or `password`, case-insensitive | `const PAYMENTS_KEY = 'fake-key-do-not-use-0000'` |
  | A literal matching a known key shape: `sk-`, `sk_live_`, `ghp_`, `AKIA` followed by 16 or more key characters | `'ghp_…'` |

- **Never copy the secret into the report.** Evidence detail names the variable and redacts the value: `PAYMENTS_KEY = 'fa…00' (24 characters)`. The report is read by people and passed to the pipeline.
- One finding per file:

  | Field | Value |
  |---|---|
  | `target` | `{ kind: 'server', name: '<path>' }` |
  | `urgency` | `critical` |
  | `confidence` | `0.9` |
  | `evidence` | `source`, ref `<path>:<line>`, one line per secret |
  | `suggestion` | Move the secret to config passed in at startup, rotate it, and remove it from git history |

## Definition of done

- [x] Tests written first (TDD) and passing
- [x] `mcp/leaked-secret` gives exactly one finding, with evidence `fixtures/mcp/leaked-secret/server.ts:6`: refs use `SourceFile.path`
- [x] `mcp/healthy` gives no findings
- [x] No finding contains the secret value: the test checks the serialised report for `fake-key-do-not-use-0000`
- [x] Short literals, and names like `apiKey` without a literal, give no findings (`it.each`)
- [x] Without `source`, the analyser is skipped with reason `does not apply`
- [x] Typecheck, lint and tests pass
- [x] `secret-exposure` row in `plans/MCP/OVERVIEW.md` matches the rules built

## Out of scope

- Secrets in config: `ServerConfigSchema` has no field that holds one.
- Keys in logs and tool outputs: `UsageEvent` stores only `argsHash` and `outputBytes`. Revisit with the `prompt-injection` open question on storing output excerpts.
