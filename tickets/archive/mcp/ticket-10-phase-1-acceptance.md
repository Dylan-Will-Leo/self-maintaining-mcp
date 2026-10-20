# Phase 1 acceptance

Branch: `feature/adapt-phase-1--phase-1-acceptance`, from `epic/adapt-phase-1`. Phase 1, ticket 10 of 10. Depends on tickets 3 to 9.

## What is the problem we are trying to solve?

Each analyser is tested alone, but the plan's precision goal is about the whole run: `healthy` yields zero findings, and each phase 1 fixture yields exactly its finding. Two recorded logs currently break that:
- `logs/overused-tool` never calls `delete_order`, so `unused-tools` flags it.
- `logs/chained-calls` never calls `delete_order`, so `unused-tools` flags it.

Both differ from `healthy` in two ways, which breaks the one-change fixture rule.

## Who is impacted?

Everyone building phase 2 and 3 analysers on these logs, and anyone demoing phase 1.

## What is the proposed solution?

Fix the two scenarios, add the default phase 1 analyser list, and add one end-to-end test over every fixture combination.

## Technical approach

- In `fixtures/logs/scripts/overused-tool.ts` and `chained-calls.ts`, add a few `alice` calls to `delete_order`, as in `healthy`. Then regenerate with `npm run fixtures:logs`.
- `src/mcp/analysers/index.ts` exports `phase1Analysers(): Analyser[]`, the six phase 1 analysers with default options.
- `src/mcp/run-adapt.e2e.test.ts` uses `it.each` over this matrix, running `runAdapt` with `phase1Analysers()` and a clock at `2026-10-01T00:00:00Z`:

  | `mcp` | `config` | `logs` | Expected findings (`analyser` → target) |
  |---|---|---|---|
  | `healthy` | `healthy` | `healthy` | none |
  | `healthy` | `healthy` | `unused-tool` | `unused-tools` → `delete_order` |
  | `healthy` | `healthy` | `slow-tool` | `tool-performance` → `list_orders` |
  | `healthy` | `expired-grant` | `healthy` | `expired-permissions` → `alice` |
  | `healthy` | `wildcard-grant` | `healthy` | `dangerous-permissions` → `support-bot` |
  | `healthy` | `unused-grant` | `healthy` | `unused-permissions` → `bob` |
  | `rug-pull` | `healthy` | `healthy` | `rug-pull` → `create_refund` |
  | `healthy` | `healthy` | `overused-tool`, `confused-agent`, `chained-calls`, `unknown-tool`, `usage-spike` | none |

- One more case runs all problems at once (`rug-pull`, `wildcard-grant`, `slow-tool`) and checks `renderReport` against an inline snapshot. This is the demo output.
- The other problem MCP fixtures (`poorly-labelled`, `injectable-tool`) change tools on purpose, so `rug-pull` correctly flags them. They're left out of the matrix until their analysers exist.

## Definition of done

- [x] Tests written first (TDD) and passing for every matrix row
- [x] `logs/overused-tool` and `logs/chained-calls` regenerated, their scenario tests still pass, and `fixtures/README.md` updated
- [x] The combined case's rendered report is committed as an inline snapshot
- [x] Typecheck, lint and tests pass
- [x] Plan step 7 ticked off: the phase 1 analysers in the plan tables match what was built
