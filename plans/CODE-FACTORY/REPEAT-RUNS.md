# Repeat runs

Code factory phase 4. Phase 3 made one run work on a real repo. Phase 4 makes the code factory safe to run again and again on the same server, as PIPELINE phase 1 will schedule it. A run doesn't redo work already in an open PR. Review comments on its own PR get follow-up commits. Anyone can read whether each agent is getting better.

## Goal

- A second `factory` run while the first run's PR is open opens no PR that repeats it.
- A reviewer's change request on a code factory PR gets a follow-up commit, or a reply saying why not, from one `revise` run.
- One table shows, for each agent and skill version, how often its work items commit, merge and need review rounds. It measures the [plan's goal](OVERVIEW.md#goal) that each specialist gets better over time.
- `learn` run from the CLI proposes every proposal kind, worked examples included.

## Scope

- In: skipping findings already in flight, revising a run from its review comments, the agent scorecard, worked examples from `learn`.
- Out: rebasing a stale PR or fixing merge conflicts — the next run starts from the new default branch. A conflicted PR is closed by a person, and its findings come back.
- Out: replies to comments on lines the run didn't change, and to general PR conversation — `revise` reads review comments on the diff only.
- Out: scheduling — PIPELINE phase 1.
- Out: filtering findings by urgency or confidence — PIPELINE phase 1, as the [open question](OVERVIEW.md#open-questions) says.

## Design

### Findings in flight

- A finding's `id` hashes its analyser, method and target (`findingId` in `src/shared/`), so the same issue has the same id in every report.
- Before intake, the `factory` command reads the server folder's earlier runs, `runs/*.json`, and asks GitHub for the state of each one's PR. A run with no PR, a dry run, counts for nothing.
- A finding is **in flight** when a work item that holds it was committed in a run whose PR is open. It is **rejected** when that PR was closed without merging: a person said no, and the next report would raise it again. Both are skipped. A finding in a merged PR is not skipped: if adapt still reports it, the fix didn't work.
- `buildWorkItems(reports, { skip })` drops the skipped ids. The run and its PR description list them, with the PR that holds each one.
- A rejected finding comes back once a person records `wont-fix` or removes it from the skip list. Finding feedback ([MCP ticket 51](../../tickets/mcp/ticket-51-finding-feedback.md)) is where that verdict lives. Until then, `--include-rejected` runs them again.

### Revising a run

- `reviseRun(run, deps)` in `src/code-factory/revise-run.ts` reads the review comments on the run's PR. It turns each unanswered change request into a revision work item, runs it like any other work item on the run's branch, pushes, and replies on the comment.
- **Only people who can merge are listened to.** A comment counts only when its author's association is `OWNER`, `MEMBER` or `COLLABORATOR`. Anyone else can comment on a public repo, and a comment is text the specialist acts on.
- **Comment text is untrusted.** It reaches the specialist in a `<data>` block with the data rules, as a finding's evidence does. The specialist's tools stay inside the worktree as in every run.
- **Routing:** a comment goes to the work item whose commit changed the commented file, and so to that work item's specialist. A comment on a file no commit changed, or that the reviewer agent judges a question rather than a change request, gets a reply that it was left for a person.
- **The same checks as a run:** the tester's rerun, the reviewer, the run budget and one commit per revision. A failed revision is dead-lettered and gets a reply with the reason. Revisions that pass are pushed to the run's branch.
- **Answered once:** the code factory's reply holds the comment id in a hidden marker. A later `revise` skips comments that already have a reply. It never resolves a thread; the person who opened it does.
- Each revision writes traces, so the learning loop sees comments and how they were answered.

### Agent scorecard

- `scoreAgents(traces, window)` in `src/code-factory/scorecard.ts` is pure: traces in, one row per agent and skill version out. A row holds work items, committed, needs a person, dead-lettered, mean review rounds, merged of committed, and cost per committed work item.
- It uses the outcome traces `pr-outcome` already writes. Work items whose PR is still open count as committed, not merged.
- The PIPELINE `scorecard` command prints it across server folders. The learning loop's PR description adds the agent's rows, for the current version and the one before, so a reviewer sees what the last change did.

### Worked examples from the CLI

- `learn` passes `examples` with the server checkouts of every `--server` folder, so a specialist's learning loop can propose worked examples. Phase 3 built the proposal but the CLI never turned it on.

## Contracts

### `reviseRun`
Turns the review comments on a run's PR into revision commits and replies.

| | |
|---|---|
| Input | `(run: CodeFactoryRun, deps: RunCodeFactoryDeps)` |
| Output | `Promise<Revision>` |
| Errors | `DirtyWorkingTree`, `GitHubAuthFailed`, `GitHubNotFound`. A PR that isn't open throws `InvalidReport` naming its state |
| Side effects | A worktree on the run's branch, commits, a push to that branch, one reply per comment, traces. LLM calls as in a run, from `config.models` |

### `scoreAgents`
Scores each agent and skill version from traces.

| | |
|---|---|
| Input | `(traces: Trace[], window: { from: string; to: string })` |
| Output | `AgentScore[]` |
| Errors | None |
| Side effects | None |

```ts
type Revision = {
  run: string;                                  // the run revised
  outcomes: (WorkItemOutcome & { comment: number })[];
  replies: { comment: number; kind: 'committed' | 'for-a-person' | 'dead-lettered'; body: string }[];
  skipped: { comment: number; reason: 'answered' | 'not-a-maintainer' }[];
  cost: CodeFactoryCost;
};

type AgentScore = {
  agent: AgentName;
  skillVersion: number;
  workItems: number;
  committed: number;
  needsPerson: number;
  deadLettered: number;
  merged: number;                               // of committed, once their PR closed
  meanReviewRounds: number;
  costPerCommittedUsd?: number;                 // unset when no work item committed or any was unpriced
};
```

### Commands

| Command | Runs | Flags | Writes |
|---|---|---|---|
| `factory` | As today, skipping findings in flight and rejected | adds `[--include-rejected]` | as today; the summary lists skipped findings |
| `revise` | `reviseRun` for one run | `--server <dir> --run <runs/id.json> [--settings <file>]` | commits pushed to the run's branch, replies, `runs/<id>-revision-<n>.json` |
| `scorecard` | `scoreAgents` over every `--server` folder's traces | `--server <dir>... [--since <iso>] [--until <iso>]` | stdout only |

## Steps

Epic `epic/code-factory-phase-4`, from `main`.

1. `learn` proposes worked examples — done, [ticket 26](../../tickets/archive/code-factory/ticket-26-learn-worked-examples.md).
2. Skip findings in flight and rejected — done, [ticket 27](../../tickets/archive/code-factory/ticket-27-findings-in-flight.md).
3. `reviseRun` — [ticket 28](../../tickets/code-factory/ticket-28-revise-run.md).
4. The `revise` command — [ticket 29](../../tickets/code-factory/ticket-29-revise-command.md).
5. The agent scorecard — [ticket 30](../../tickets/code-factory/ticket-30-agent-scorecard.md).
6. Check phase 4 end to end — [ticket 31](../../tickets/code-factory/ticket-31-phase-4-acceptance.md).

## Open questions

- Should `revise` run on a schedule, or only when a person asks? Start on demand. Decide when PIPELINE phase 1 schedules `run`.
- How long should a rejected finding stay skipped with no verdict? Forever for now; decide once finding feedback is built.
