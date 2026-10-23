# Phase 3 acceptance

Branch: `feature/adapt-phase-3--phase-3-acceptance`, from `epic/adapt-phase-3`. Phase 3, ticket 32 of 32. Depends on tickets 22 to 31.

## What is the problem we are trying to solve?

Each phase 3 analyser is tested alone. Plan step 9 is about the whole run: malformed model output lands in `skipped`, non-security analysers never receive `source`, and the clean baseline still gives zero findings, now without any model call.

## Who is impacted?

Everyone building phase 4 or `PIPELINE` on the adapt report, and anyone demoing it.

## What is the proposed solution?

Add the phase 3 analysers to the default list, and run the end-to-end matrix with a fake model.

## Technical approach

- `src/mcp/analysers/index.ts` exports `phase3Analysers()`, and `defaultAnalysers()` becomes phase 1, 2, then 3.
- `src/mcp/run-adapt.e2e.test.ts` passes `createFakeModel` with every analyser's `-valid` fixture. Rows that change or are added:

  | `mcp` | `config` | `logs` | Expected findings (`analyser` → target) |
  |---|---|---|---|
  | `healthy` | `healthy` | `chained-calls` | `chaining-patterns` → `list_orders → get_order → create_refund` |
  | `healthy` | `healthy` | `unknown-tool` | `missing-tools` → `cancel_order` |
  | `healthy` | `healthy` | `usage-spike` | `usage-anomaly` → `support-bot` |
  | `poisoned-description` | `healthy` | `healthy` | `prompt-injection` → `get_order`, `rug-pull` → `get_order` |
  | `injectable-tool` | `healthy` | `healthy` | Written out in the test: `input-injection` → `export_orders`, plus the `rug-pull` and `unused-tools` findings the added tool causes |
  | `poorly-labelled` | `healthy` | `healthy` | Phase 2's eight findings, plus `tool-naming` → `data` and `tool-overlap` → `fetch_orders` |

- The `injectable-tool` row loads `withSource: true`.
- `healthy` makes no model call at all.
- Each run makes at most one model call per analyser.
- A run with one analyser's `-malformed` fixture lists it in `skipped` and keeps every other finding (`it.each` over the phase 3 analysers).
- A `withSource: true` run: no prompt from a non-security analyser contains source text. Read it from the fake model's recorded calls.
- Replace the demo case with one that mixes the three phases: `poisoned-description` + `weak-api-keys` + `chained-calls`. Update its inline snapshot.

## Definition of done

- [ ] Tests written first (TDD) and passing for every matrix row
- [ ] `phase3Analysers()` and `defaultAnalysers()` exported from `src/mcp/index.ts`
- [ ] `healthy` makes zero model calls, and no run makes more than one per analyser
- [ ] Malformed output for each phase 3 analyser lands in `skipped`, and the run still succeeds
- [ ] No non-security prompt contains source
- [ ] The new demo report is committed as an inline snapshot, with no working injection or secret in it
- [ ] Typecheck, lint and tests pass
- [ ] Plan step 9 links point at the archived tickets, and the phase 3 rows match what was built
