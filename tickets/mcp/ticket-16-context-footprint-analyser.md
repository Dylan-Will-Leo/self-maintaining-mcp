# `context-footprint` analyser

Branch: `feature/adapt-phase-2--context-footprint-analyser`, from `epic/adapt-phase-2`. Phase 2, ticket 16 of 21. Depends on [session signals](../archive/mcp/ticket-12-session-signals.md).

## What is the problem we are trying to solve?

An agent loads the whole tool list into its context, and every tool output after that. A long description or a large output costs tokens on every session and pushes out the context the agent needs for the task.

## Who is impacted?

Agents calling the server and the users paying for their tokens.

## What is the proposed solution?

Flag tool definitions and tool outputs that are too large, with their size in bytes.

## Technical approach

- `src/mcp/analysers/context-footprint.ts` exports `createContextFootprintAnalyser(thresholds?)`. Category `optimisation`. Defaults:

  | Threshold | Default |
  |---|---|
  | `maxToolBytes` | `2000`: one tool's name, description and input schema as canonical JSON |
  | `maxToolListBytes` | `8000`: the whole tool list |
  | `maxOutputBytes` | `10000`: a tool's `p95OutputBytes` |
  | `minCalls` | `20` calls before the output rule applies |

- Sizes use `canonicalJson` from `src/mcp/canonical-json.ts` and UTF-8 byte length, so they match across runs.
- Findings:

  | Rule | `target` | Evidence |
  |---|---|---|
  | Tool over `maxToolBytes` | `{ kind: 'tool', name }` | `tools`, ref `<tool>`: `get_order definition is 3412 bytes (threshold 2000)` |
  | Tool list over `maxToolListBytes` | `{ kind: 'server', name: ctx.config.name }` | `tools`, ref `tools/list`: `9 tools, 9120 bytes (threshold 8000)` |
  | Output over `maxOutputBytes` | `{ kind: 'tool', name }` | `logs`, ref `<tool>`: `p95 output 14200 bytes over 137 calls (threshold 10000)` |

  The definition and output rules on one tool give one finding with both evidence lines. Urgency `medium`, confidence `0.9`.
- New fixture `mcp/long-description`: `healthy` with `get_order`'s description padded to over 2,000 bytes of plausible usage notes. Add it to `fixtures/README.md` and to the `diffFromHealthy` test.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `mcp/long-description` gives exactly one finding, for `get_order`
- [ ] `mcp/healthy` with `logs/healthy` gives no findings
- [ ] The output rule fires on `logs/healthy` when `maxOutputBytes` is set below its p95, and the tool list rule when `maxToolListBytes` is set below its size (`it.each`)
- [ ] A tool under `minCalls` gives no output finding
- [ ] `mcp/long-description` added, listed in `fixtures/README.md` and covered by the `diffFromHealthy` test
- [ ] Typecheck, lint and tests pass
- [ ] `context-footprint` row in `plans/MCP/OVERVIEW.md` lists the three rules

## Out of scope

- Counting tokens instead of bytes: tokenisers differ by model. Bytes are stable and good enough to rank.
- A log fixture with large outputs: the fixture servers hold three orders, so their outputs are small. The output rule is tested with a lowered threshold instead.
