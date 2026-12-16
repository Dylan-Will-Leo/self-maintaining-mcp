# Live `factory` progress in the page

Branch: `feature/web-ui--factory-progress-page`, from `epic/web-ui`. Step 6 of the [web UI plan](../../plans/PIPELINE/WEB-UI.md). Depends on [running commands as jobs](../archive/pipeline/ticket-19-run-commands.md), and starts once `epic/cli-ui` [ticket 11](../archive/pipeline/ticket-11-factory-progress.md) is in `main` and `main` is merged into `epic/web-ui`.

## What is the problem we are trying to solve?

A `factory` job runs for a minute or more. Without progress, the page shows a spinner and nothing about which work item is on which step, or why one went to a person.

## Who is impacted?

Whoever starts `factory` from the page, and anyone watching a demo of it.

## What is the proposed solution?

While a `factory` job runs, its page shows one row per work item that updates as each agent finishes a step, the same rows the terminal shows, then the run's summary and a link to the run page.

## Technical approach

- Ticket 11 builds the progress model, `applyTrace(state, trace) → state`, from the run's traces inside the `factory` command. This ticket adds an optional `progress?: (state) => void` to `CommandIo`. The `factory` command calls it after each trace, and the terminal view and the job runner both use it. If ticket 11 is built with that hook already, this ticket only uses it.
- The job runner sends each state as a `progress` server-sent event. `renderFactoryProgressHtml(state)` in `src/pipeline/web/pages/` draws the rows from the same state the terminal draws.
- Events are throttled as the terminal's redraws are, to at most 10 a second.
- A page opened after the job started gets the latest state first, then live events.

## Definition of done

- [ ] Tests written first (TDD) and passing: a `factory --dry-run` job with the fake model sends `progress` events whose states match `applyTrace` over the same traces
- [ ] `renderFactoryProgressHtml` snapshots at the same three points as the terminal's
- [ ] A page opened partway through gets the latest state first
- [ ] The terminal progress tests pass unchanged
- [ ] Typecheck, lint, build and the relevant tests pass
