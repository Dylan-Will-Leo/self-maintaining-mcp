# Finding feedback: the `feedback` command and `fixed` verdicts

Branch: `feature/improvement-loop--finding-feedback`, from `epic/improvement-loop`. Step 1 of the [improvement loop plan](../../plans/MCP/IMPROVEMENT-LOOP.md).

## What is the problem we are trying to solve?

Maintainers have no way to say what they think of a finding. One that is normal for their server comes back on every run, and nothing records that someone already judged it.

## Who is impacted?

MCP server maintainers reading adapt reports, and the improvement loop, which needs their verdicts as input.

## What is the proposed solution?

A `feedback.jsonl` in each server folder holds one verdict per line. People add `wont-fix` or `false-positive` with a new `feedback` command. `pr-outcome` adds `fixed` for each finding a merged code factory run fixed.

## Technical approach

- `FindingFeedbackSchema` and `type FindingFeedback` in `src/mcp/finding-feedback.ts`, as the plan's contract. `parseFeedbackLog(text)` reads the file, one line at a time, naming the line on error. `latestVerdicts(feedback)` keeps the newest verdict per finding.
- `serverFolderPaths` gains `feedback`.
- `src/pipeline/commands/feedback.ts`: `--server --finding --verdict --by [--note]`. It checks that the id appears in one of the server's adapt reports, then appends the line with the clock's time.
- `recordPullRequestOutcome` returns the fixed finding ids of a merged run. `pr-outcome` appends one `fixed` verdict per id, `by: pr-outcome`.

## Definition of done

- [ ] Tests written first (TDD): a verdict on a reported finding is appended; an unknown id exits `1`; an invalid line names its line number
- [ ] A merged run appends one `fixed` verdict per fixed finding; a closed or changes-requested PR appends none
- [ ] Typecheck, lint and the relevant tests pass
- [ ] PIPELINE CLI table, server folder layout and `.claude/MAP.md` runtime files updated
