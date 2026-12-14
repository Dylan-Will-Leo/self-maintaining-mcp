# Terminal summaries for `spec`, `adapt`, `replay` and `collect`

Branch: `feature/cli-ui--terminal-summaries`, from `epic/cli-ui`. Step 1 of the [CLI UI plan](../../plans/PIPELINE/CLI-UI.md).

## What is the problem we are trying to solve?

Each command prints one line of JSON and nothing else. A person in a terminal sees `{"reports":{...},"findings":{"critical":1,...}}` and has to open the markdown report to learn what was found.

## Who is impacted?

Anyone running the CLI by hand, and anyone reading a screenshot of it.

## What is the proposed solution?

In a terminal, each command also prints a short summary to stderr: one line per finding with its urgency in colour, the totals, skipped analysers and dead letters, and the report path. Stdout keeps its JSON line, so scripts and CI see no change.

```
adapt · orders · 2026-11-10 → 2026-12-08 · rules only

  ● critical  rug-pull            list_orders changed since it was approved
  ● medium    unused-permissions  grant support-bot unused for 28 days
  ● low       tool-schema         list_orders has a loose input schema

  3 findings · 1 critical · 1 medium · 1 low   (4 analysers skipped)
  → reports/2026-12-08-adapt.md
```

## Technical approach

- `src/pipeline/ui/`: pure renderers, `renderSpecSummary`, `renderAdaptSummary` and `renderCollectSummary`, from the parsed report to a string, with `{ colour: boolean, width: number }`. `replay` uses the adapt one.
- `picocolors` as a direct dependency (ISC): urgency colours, dim paths. Off when `NO_COLOR` is set.
- `CommandDeps` gains `isTty: boolean`, `columns: number` and `colour: boolean`. `bin.ts` sets them from `process.stderr`. Each command writes the summary through `deps.stderr` only when `isTty` is true.
- Long titles are cut to the terminal width. More than 10 findings show the first 10 by urgency and `…and n more`.

## Definition of done

- [x] Tests written first (TDD) and passing: each renderer against the report fixtures in `fixtures/reports/`, colour off, as inline snapshots
- [x] A test showing that with `isTty` false, stderr gets nothing new and stdout is unchanged
- [x] A test showing `NO_COLOR` turns colour off
- [x] Typecheck, lint, build and the relevant tests pass
- [x] `plans/PIPELINE/OVERVIEW.md` `### CLI` says what a command prints in a terminal
