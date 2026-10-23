# Phase 2 acceptance

Branch: `feature/adapt-phase-2--phase-2-acceptance`, from `epic/adapt-phase-2`. Phase 2, ticket 21 of 21. Depends on tickets 11 to 20.

## What is the problem we are trying to solve?

Each phase 2 analyser is tested alone. The plan's precision goal is about the whole run: `healthy` yields zero findings, and each fixture yields exactly its findings, with phase 1 and phase 2 analysers running together.

## Who is impacted?

Everyone building phase 3 on these analysers, and anyone demoing the adapt report.

## What is the proposed solution?

Add the phase 2 analysers to the default list, and extend the end-to-end matrix to cover every phase 2 fixture.

## Technical approach

- `src/mcp/analysers/index.ts` exports `phase2Analysers(): Analyser[]`, the eight phase 2 analysers with default options, and `defaultAnalysers()`, phase 1 then phase 2.
- `src/mcp/run-adapt.e2e.test.ts` runs `defaultAnalysers()`. Rows that change or are added:

  | `mcp` | `config` | `logs` | Expected findings (`analyser` → target) |
  |---|---|---|---|
  | `healthy` | `healthy` | `overused-tool` | `overused-tools` → `get_order` |
  | `healthy` | `healthy` | `confused-agent` | `tool-confusion` → `get_order` |
  | `healthy` | `expired-grant` | `healthy` | `middleware-audit` → `withUsage`, `expired-permissions` → `alice` |
  | `healthy` | `no-rate-limit` | `healthy` | `middleware-audit` → `rateLimit` |
  | `healthy` | `weak-api-keys` | `healthy` | `api-keys` → `auth.keysInQuery`, `api-keys` → `auth.maxKeyAgeDays` |
  | `healthy` | `exposed-transport` | `healthy` | `transport-exposure` → `http.host`, `transport-exposure` → `http.allowedOrigins` |
  | `leaked-secret` | `healthy` | `healthy` | `secret-exposure` → `server.ts` |
  | `loose-schema` | `healthy` | `healthy` | `rug-pull` → `list_orders`, `tool-schema` → `list_orders` |
  | `long-description` | `healthy` | `healthy` | `rug-pull` → `get_order`, `context-footprint` → `get_order` |
  | `poorly-labelled` | `healthy` | `healthy` | Written out in the test: `tool-schema` → `list_orders`, plus the `rug-pull`, `unused-tools` and `unused-permissions` findings its renamed and added tools cause |

  Rows with a problem `mcp/` fixture expect `rug-pull` too: their tools differ from `config/healthy/tool-snapshot.yaml` on purpose. The `leaked-secret` row loads `withSource: true`.
- Every other phase 1 row keeps its expected findings. `chained-calls`, `unknown-tool` and `usage-spike` still give none: their analysers are phase 3.
- Replace the demo case with one that runs phase 1 and 2 problems together, `rug-pull` + `weak-api-keys` + `confused-agent`, and update its inline snapshot.

## Definition of done

- [x] Tests written first (TDD) and passing for every matrix row
- [x] `defaultAnalysers()` used by the end-to-end test, and exported from `src/mcp/index.ts`
- [x] The new demo case's rendered report is committed as an inline snapshot, with no secret value in it
- [x] Typecheck, lint and tests pass
- [x] Plan step 8 ticked off: the phase 2 rows in the plan tables match what was built
