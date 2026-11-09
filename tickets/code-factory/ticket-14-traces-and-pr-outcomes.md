# Traces and PR outcomes

Branch: `feature/code-factory--traces-and-pr-outcomes`, from `epic/code-factory`. Ticket 14 of 17. Depends on [review loop and budget](../archive/code-factory/ticket-07-review-loop-and-budget.md) and [GitHub client](../archive/code-factory/ticket-08-github-client.md).

## What is the problem we are trying to solve?

Agents can only learn from what is recorded. Today a run leaves a PR and dead letters, but no record of each step, which memory versions it used, or what a person thought of the result.

## Who is impacted?

The learning loop, and anyone debugging why a specialist made a change.

## What is the proposed solution?

Record one trace for every agent step, and add the PR's outcome and review comments to the run's traces once the PR closes.

## Technical approach

- `src/code-factory/trace.ts`:
  - `TraceSchema` (zod), from the `Trace` type in the plan;
  - `createJsonlTraceSink(path)` and `createMemoryTraceSink()`, like the dead letter sinks.
- `TraceSink` joins the `runCodeFactory` deps. Every graph node, and the orchestrator's intake, commit and PR steps, writes one trace.
- What a trace may hold:
  - **Diff summaries only:** files and line counts, never file contents.
  - Tool call arguments are hashed, like `UsageEvent.argsHash`.
  - Every string goes through the `src/shared/redact.ts` rules before it is written.
- `recordPullRequestOutcome(run, deps)`:
  - reads the PR through `GitHubClient.getPullRequest`;
  - once it is merged or closed, writes one outcome trace per commit: `merged`, `changes-requested` or `closed`, plus the review comments on that commit's lines;
  - runs on demand or on a schedule.
- `GitHubClient.getPullRequest` reads every page of review comments. Today it reads only the first 100 (`per_page=100`). It follows the `link` header's `rel="next"` URL until there is none, with the same timeout and retries as every other request.
- `PullRequestStatus.comments` becomes `{ body: string; commitId: string; path: string }[]`, from each review comment's `body`, `commit_id` and `path`. Today it holds only the text, so an outcome trace can't tell which commit a comment is on. Update the `GitHubClient` type in `plans/CODE-FACTORY/OVERVIEW.md` and `test/fake-github.ts` to match.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] A `loose-schema` run writes one valid trace per agent step, each with the memory versions it loaded
- [ ] No trace holds file contents, raw tool arguments or a fake secret from `mcp/leaked-secret`
- [ ] A merged fake PR adds one outcome trace per commit, and an open PR adds none
- [ ] `getPullRequest` returns the review comments from every page, against an injected fake `fetch` (`it.each` over one page and three pages)
- [ ] Each review comment carries its `commitId` and `path`, and an outcome trace holds only the comments on its own commit
- [ ] Typecheck, lint and tests pass
- [ ] The `Trace` type and trace log contract in `plans/CODE-FACTORY/OVERVIEW.md` match what was built
