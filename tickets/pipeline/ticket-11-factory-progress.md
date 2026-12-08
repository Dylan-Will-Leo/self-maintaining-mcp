# Live `factory` progress

Branch: `feature/cli-ui--factory-progress`, from `epic/cli-ui`. Step 2 of the [CLI UI plan](../../plans/PIPELINE/CLI-UI.md). Depends on [terminal summaries](../archive/pipeline/ticket-10-terminal-summaries.md).

## What is the problem we are trying to solve?

`factory` runs for a minute or more, calling models and running checks, and prints nothing until it ends. A person can't tell whether it's working, which step it's on, or why a work item was left for a person.

## Who is impacted?

Anyone running `factory` by hand, and the demo.

## What is the proposed solution?

In a terminal, `factory` shows one line per work item that updates as each agent finishes its step, then a summary.

```
factory · orders · 2 work items · dry run

  create_refund   api-compatibility   tester ✓  specialist ✓  review ✗ → ✓   committed e930c2d
  list_orders     tool-design         tester ✓  specialist ◌                 running

  1 committed · 0 for a person · $0.006 · 41 s
```

A work item left for a person, or that failed, shows the reason on the next line.

## Technical approach

- The `factory` command wraps the run's `TraceSink`: each trace is written as today and passed to a progress model, `applyTrace(state, trace) → state`, in `src/pipeline/ui/`. The code factory doesn't change.
- `renderFactoryProgress(state, options) → string`, redrawn in place with ANSI cursor moves when `isTty` is true. Without a terminal, nothing is printed, as in [ticket 10](../archive/pipeline/ticket-10-terminal-summaries.md).
- The end summary comes from the run's result: commits, work items for a person, cost, duration, branch and PR.
- Redraws are throttled to at most 10 a second.

## Definition of done

- [ ] Tests written first (TDD) and passing: `applyTrace` over the traces of a recorded run (the `looseSchema` and `requiredField` cases in `run-code-factory.test.ts`), and `renderFactoryProgress` snapshots at three points in it
- [ ] A test showing that with `isTty` false, stderr gets nothing new and stdout is unchanged
- [ ] Typecheck, lint, build and the relevant tests pass
- [ ] `plans/PIPELINE/OVERVIEW.md` `### CLI` updated
