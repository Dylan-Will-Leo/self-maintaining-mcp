# GitHub client

Branch: `feature/code-factory--github-client`, from `epic/code-factory`. Ticket 8 of 17. Depends on [`tool-design` end to end](../archive/code-factory/ticket-06-tool-design-end-to-end.md).

## What is the problem we are trying to solve?

Runs only open PRs on the fake GitHub. To reach a real repo the code factory needs a GitHub client. It must not be able to merge, and it must handle timeouts and rate limits like any outbound HTTP.

## Who is impacted?

MCP server maintainers who receive the PRs.

## What is the proposed solution?

A small GitHub client that can only open a draft PR and read a PR's outcome.

## Technical approach

- `src/code-factory/github-client.ts` exports `createGitHubClient({ token, fetch })`, implementing `GitHubClient`:
  - `openPullRequest` calls `POST /repos/{owner}/{repo}/pulls` with `draft: true`, so a person marks it ready.
  - `getPullRequest` returns its state, merged flag and review comments, for [traces](ticket-14-traces-and-pr-outcomes.md).
  - **There is no merge, approve or delete method.**
- Requests have a 10-second timeout and retry with backoff on 5xx and on `429` and secondary rate limits, honouring `retry-after`.
- `AgentConfig` gains `githubToken`, read from `GITHUB_TOKEN` at the entry point, and never logged or traced.
- Errors are named: `GitHubAuthFailed` (401, 403), `GitHubNotFound` (404), `GitHubRateLimited` (after retries).

## Definition of done

- [ ] Tests written first (TDD) and passing, against an injected fake `fetch`. No real network
- [ ] `openPullRequest` sends the repo, base, head, title, body and `draft: true`, and returns the PR URL
- [ ] A `429` with `retry-after` is retried, and a 5xx is retried with backoff up to the limit (`it.each`)
- [ ] 401, 403 and 404 throw their named errors
- [ ] The token never appears in an error message, a trace or a dead letter
- [ ] Typecheck, lint and tests pass
- [ ] The `GitHubClient` type in `plans/CODE-FACTORY/OVERVIEW.md` gains `getPullRequest` and says PRs are drafts
