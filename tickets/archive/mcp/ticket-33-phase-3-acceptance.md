# Phase 3 acceptance

Branch: `feature/adapt-phase-3--phase-3-acceptance`, from `epic/adapt-phase-3`. Phase 3, ticket 33 of 33. Depends on tickets 22 to 32.

## What is the problem we are trying to solve?

Each phase 3 analyser is tested alone. Plan step 9 is about the whole run: a failed model step is dead-lettered without losing rule findings, non-security analysers never receive `source`, and the clean baseline still gives zero findings.

## Who is impacted?

Everyone building phase 4 or `PIPELINE` on the adapt report, and anyone demoing it.

## What is the proposed solution?

Add the phase 3 analysers to the default list, and run the end-to-end matrix with a fake model.

## Technical approach

- `src/mcp/analysers/index.ts` exports `phase3Analysers()`, and `defaultAnalysers()` becomes phase 1, 2, then 3.
- `src/mcp/run-adapt.e2e.test.ts` passes `createFakeModel` with every analyser's `-valid` fixture for problem rows, and empty responses for `healthy`. Rows that change or are added:

  | `mcp` | `config` | `logs` | Expected findings (`analyser` `method` → target) |
  |---|---|---|---|
  | `healthy` | `healthy` | `chained-calls` | `chaining-patterns` rules and model → `list_orders → get_order → create_refund` |
  | `healthy` | `healthy` | `unknown-tool` | `missing-tools` model → `cancel_order` |
  | `healthy` | `healthy` | `usage-spike` | `usage-anomaly` rules and model → `support-bot` |
  | `healthy` | `healthy` | `overused-tool` | `overused-tools` rules and model → `get_order` |
  | `healthy` | `healthy` | `confused-agent` | `tool-confusion` rules and model → `get_order` |
  | `poisoned-description` | `healthy` | `healthy` | `prompt-injection` rules and model → `get_order`, `rug-pull` → `get_order` |
  | `injectable-tool` | `healthy` | `healthy` | Written out in the test: `input-injection` rules and model → `export_orders`, plus the `rug-pull` and `unused-tools` findings the added tool causes |
  | `poorly-labelled` | `healthy` | `healthy` | Phase 2's eight findings, plus `tool-naming` model → `data`, and `tool-overlap` model → `fetch_orders` |

- The `injectable-tool` row loads `withSource: true`.
- `healthy` makes exactly one model call per analyser with a model step, hybrid or model only, and gives zero findings and zero dead letters.
- A run with one analyser's `-malformed` fixture keeps its rule findings, if it has rules, and every other analyser's findings, and writes one dead letter (`it.each` over the analysers with a model step).
- A `withSource: true` run: no prompt from a non-security analyser contains source text. Read it from the fake model's recorded calls.
- Replace the demo case with one that mixes the three phases: `poisoned-description` + `weak-api-keys` + `chained-calls`, with `chaining-patterns` malformed so the report shows a dead letter. Update its inline snapshot.

## Definition of done

- [x] Tests written first (TDD) and passing for every matrix row
- [x] `phase3Analysers()` and `defaultAnalysers()` exported from `src/mcp/index.ts`
- [x] `healthy` makes one model call per analyser with a model step, and gives no findings and no dead letters
- [x] Malformed output for each analyser with a model step keeps its rule findings and writes one dead letter
- [x] No non-security prompt contains source
- [x] The new demo report is committed as an inline snapshot, with no working injection or secret in it
- [x] Typecheck, lint and tests pass
- [x] Plan step 9 links point at the archived tickets, and the phase 3 rows match what was built
