# `reviseRun`: answer review comments with follow-up commits

Branch: `feature/code-factory-phase-4--revise-run`, from `epic/code-factory-phase-4`. Step 3 of [repeat runs](../../../plans/CODE-FACTORY/REPEAT-RUNS.md).

## What is the problem we are trying to solve?

When a reviewer asks for a change on a code factory PR, nothing happens until a person makes it by hand. The comment only reaches the agents later, as a pattern for the learning loop. The [open question](../../../plans/CODE-FACTORY/OVERVIEW.md#open-questions) asked whether the code factory should answer its own reviews. This ticket answers yes, with the limits in the plan.

## Who is impacted?

Maintainers reviewing code factory PRs, and the specialists, which learn from how comments were answered.

## What is the proposed solution?

For one run, the code factory reads the review comments on its PR from people who can merge. It makes one follow-up commit per change request, checked by the tester and reviewer as in a run, pushes them to the PR's branch, and replies to each comment with the commit or the reason it didn't make one.

## Technical approach

- `GitHubClient` gains `listReviewComments(url)`, which returns `id`, `author`, `authorAssociation`, `inReplyTo`, `path`, `commitId` and `body`, and `replyToReviewComment(url, id, body)`. Responses are parsed with zod. `getPullRequest` keeps its current shape.
- `reviseRun({ run, repo }, deps)` in `src/code-factory/revise-run.ts`. `repo` is the local checkout, which a run file doesn't name. `CodeFactoryRun` gains `window`, the adapt report's, which the revision's rerun needs:
  1. Refuse a PR that isn't open.
  2. Keep comments by `OWNER`, `MEMBER` or `COLLABORATOR` that start a thread and have no reply carrying the code factory's marker, `<!-- code-factory:reply:<id> -->`.
  3. Route each to the work item whose commit changed `path`. No such commit: reply "left for a person".
  4. Open a worktree on the run's branch (`GitClient.openBranchWorktree`, `openRunWorkspace`). It refuses a dirty tree and needs the branch to match the remote, else `BranchDiverged`.
  5. Run each as a revision work item: the comment goes in a `review_comment` data block, then tester, specialist, tester, reviewer. The reviewer can return `question`, which gives a "left for a person" reply and no commit.
  6. Push, then reply. A reply never quotes the comment back.
- The run budget applies to the whole revision. Each revision writes traces with `revisionOf: <comment id>`.
- Prompts: the tester, specialist and reviewer prompts gain the data block, since the tester writes the test for the comment too. Their versions go to 5, 5 and 3. They have no snapshots.
- LLM fixtures: `fixtures/llm/*-revise-status-description.json` for a change request and `reviewer-review-revise-question.json` for a question. The failing revision reuses the run's own `tool-design-change`, which no longer applies.

## Definition of done

- [x] Tests written first (TDD) and passing, with the fake model and a fake GitHub: a maintainer's change request on a committed file gives one commit on the run's branch and a reply naming it
- [x] A comment by a `CONTRIBUTOR` or `NONE` is skipped as `not-a-maintainer`; a comment already answered is skipped as `answered`
- [x] A comment on a file no commit changed, and one the reviewer judges a question, get a "left for a person" reply and no commit
- [x] A revision that fails its checks is dead-lettered with a reply giving the reason, and nothing is pushed for it
- [x] A closed PR throws, naming its state
- [x] Typecheck, lint, build and the relevant tests pass
- [x] CODE-FACTORY plan: a `### reviseRun` contract, `## Types`, the open question removed
