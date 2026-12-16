# CODE-FACTORY

The code factory turns adapt reports and spec reports into one reviewed pull request on an MCP server's repo. A deterministic orchestrator splits the findings into work items, specialist coding agents make the changes, and tester and reviewer agents check them. It opens the PR and never merges it.

## Goal

- One run turns the open findings for one MCP server into one PR, with one commit per work item.
- Every change is tested. The analyser that raised the finding is rerun, and it no longer reports it.
- Each specialist gets measurably better at its findings over time, from traces and PR feedback: fewer review rounds and more merged commits per work item.
- A human approves every PR, and every change an agent makes to its own skills or memory.

## Scope

- In:
  - the orchestrator and work items;
  - the specialists, tester and reviewer;
  - the workspace (git worktree and tool sandbox);
  - traces, agent memory and the learning loop;
  - opening the PR;
  - fixtures for all of them.
- Out: merging or deploying — a human merges the PR.
- Out: changing the API itself — we only read its spec, and adapt the MCP server to it.
- Out: findings that need a person, such as rotating a key after `usage-anomaly`, or judging whether a `rug-pull` was malicious — the PR description lists them, unchanged.

## Design

```
 adapt report    spec report
       └────┬─────────┘
            ▼
      orchestrator ── validates, groups findings into work items, routes them
            │
   ┌────────┼────────┐            one graph per work item, one at a time, in the run's worktree
   ▼        ▼        ▼
 tester → specialist → tester → reviewer ──► commit, or dead letter
   └────────┼────────┘
            ▼
      orchestrator ──► one PR on the MCP server's repo
            │
  traces ───┴──► learning loop ──► PR to the agent's skills and memory
```

- The code factory runs after an adapt run or a spec agent run, on a schedule or on demand.
- **The orchestrator is plain code, not a model.** It validates, routes, orders and commits by fixed rules, and it holds no memory. Report text can quote attacker-written text, so no model decides what reaches a coding agent.
- **The orchestrator never trusts a report.** It parses each one with `AdaptReportSchema`, or `SpecReportSchema` when it has `spec`. Every finding is kept for now. Filtering by urgency or confidence comes later in the pipeline. `buildWorkItems` routes each finding to a specialist by analyser. The findings on one target that route to the same specialist, rule and model findings together, become one work item. Its urgency is the highest of its findings.
- Work items run in urgency order, `critical` first, then by id, within a run budget, `RunBudget` in `src/code-factory/budget.ts`:
  - `maxWorkItems`, follow-ups included, checked before each work item;
  - `maxCostUsd`, checked before each work item and each model call. Each call costs its usage metadata's tokens at the agent's price from `deps.prices`. A call that reports no token usage fails its step, so the budget is never skipped;
  - `maxReviewRounds` per work item.
  - Work items left when the budget runs out are `not-attempted`, and the PR lists them. A work item whose model call finds the cost budget spent is dead-lettered at that step.
  - Every run reports what it spent in `CodeFactoryRun.cost`, totalled and per agent and per work item, from `RunSpend.summary()`. Each step trace that charged a model call holds its `costUsd`.
- **The workspace refuses a dirty working tree** and works in a git worktree on a new branch, `code-factory/<server>-<date>`, or `-2`, `-3` and on when an earlier run that day kept its branch. It never touches the current branch. `openWorkspace` throws `DirtyWorkingTree`, or `DetachedHead` when the repo isn't on a branch, before anything else runs. It then records that branch as the PR's base, adds the worktree in a temp dir and links the repo's `node_modules` into it, so `npm` runs without an install. A `node_modules/` ignore rule doesn't match that link, so `GitClient` leaves it out of every stage, clean and file list itself, and `removeWorktree` removes the link before the worktree, since Git for Windows would empty the folder it points to. If linking fails, the worktree and branch are removed.
- A run with no work items opens no worktree. The worktree is removed when the run ends, even when it throws. When nothing was committed, its branch is deleted too and no PR opens. A branch with commits is kept if pushing fails.
- All reports in a run must name the same server, or the run throws `InvalidReport`.
- **One worktree per run.** Work items run one at a time and commit in order on its branch, so each starts from the commits before it. Two work items on one target don't conflict: the second builds on the first.
- **Every commit passes the full suite on its own**, so a later work item never has to fix an earlier one.
- Agents only get the sandboxed tools from `createWorkspaceTools(worktree, run)`. A rejected call throws `ToolRejected`:
  - `read_file` and `search`: only paths inside the worktree, after resolving `..` and symlinks, and never `.git/`.
  - `apply_patch`: a unified diff, applied atomically with `git apply --recount`, since models miscount hunk line totals. Rejected when `git apply --numstat` lists a path outside the worktree or in `.git/`, when it changes over 400 lines, or when it creates a symlink or binary file.
  - `run_command`: only `npm test`, `npm run lint` and `npm run typecheck`, with a 5-minute timeout. Returns the exit code, or that it timed out, and the last 200 lines of output.
    - A check's environment is `ALLOWED_CHILD_ENV`, from `src/code-factory/child-env.ts`, the same allowlist the process tool lister uses: the SDK's defaults (`PATH`, `HOME` and the user and shell names) and `NODE_ENV=test`. Model keys and `GITHUB_TOKEN` never reach code the model wrote.
  - No other shell or network access. The orchestrator alone calls GitHub, through an injected `GitHubClient`.
- `createGitHubClient({ token, fetch, sleep })` in `src/code-factory/github-client.ts` can only open a draft PR and read a PR's state and review comments. **It has no merge, approve or delete method.**
  - Each request times out after 10 seconds. A 5xx, a `429` or a secondary rate limit (`403` with `retry-after`) is retried up to 4 attempts, waiting `retry-after` or backing off from 1 second. A wait over 60 seconds isn't retried.
  - Errors: `GitHubAuthFailed` (401, 403), `GitHubNotFound` (404), `GitHubRateLimited` (still limited after retries), `GitHubRequestFailed` (any other failure, or a body that fails its zod schema). No error carries the token.
- Each work item runs as a LangGraph.js graph with checkpoints. After a crash, the run resets the worktree to its last commit and resumes the work item in progress from its checkpoint:
  1. The tester writes a failing test that shows the finding.
  2. The specialist changes the code until that test passes.
  3. The tester runs the full suite, then reruns the analyser that raised the finding, through `runAdapt`, or `runSpecAgent` for the `api-compatibility` and `api-coverage` specialists. The finding must be gone, and no new finding may appear on the same target. **A finding whose evidence is only `logs` is exempt:** the rerun uses the old usage log, so it can't show the fix. When the rerun still reports it, the PR marks it to be confirmed by the next adapt run. When it doesn't, the change removed its target, such as an unused grant, and it counts as fixed.
     - The rerun reads `server.yaml`, `permissions.yaml` and `tool-snapshot.yaml` from the worktree root, the source under `src/` without test files, and the tool list from an injected `ToolLister`. Only the `security` analysers get the source.
     - An analyser that fails on the rerun fails the step, since it reports no findings.
     - **A spec rerun checks the server against the new spec alone**, `deps.api.spec` as both `before` and `after`, with `api-bindings.yaml` from the worktree root and the listed tools. The snapshot moves to that spec once the server catches up, so no spec change is left to report. A binding to a removed or renamed operation, or to a missing tool, throws `InvalidBindings` and fails the step. The spec analysers read only specs and bindings, never the server's code, so for request, response and auth changes the tester's test is the proof.
  4. The reviewer checks the diff against its own skill, the target repo's conventions (its `CLAUDE.md` or `AGENTS.md` and lint config, when it has them) and the finding. It approves, or asks for changes and sends its comments back to step 2, which changes the code on top of the last change. Steps 2 to 4 then run again, up to `maxReviewRounds` reviews. Changes still requested at the last round fail the step.
- Each step is one structured output call validated with zod: the tester returns `{ patch }` or `{ needsPerson }` when no test can show the finding, the specialist `{ patch, handoffs? }` or `{ needsPerson }`, and the reviewer `{ verdict: 'approve' | 'changes-requested', comments }`. Patches are applied with `apply_patch`. The tester's patch may change only test files (under `test/`, `tests/` or `__tests__/`, or named `*.test.*` or `*.spec.*`), and its test must fail before the change and pass after it.
- Prompts are `ChatPromptTemplate`s in `src/code-factory/prompts.ts`, one per step, each with a `version`. The system message is the agent's memory, its task and `DATA_RULES` from `src/shared/`. The findings, the diff and every worktree file that git doesn't ignore are `<data>` blocks. Binary files are left out. An agent gets the skill of every analyser in its work item. With a work history, the specialist also gets `similar_work`: see [Work history](#work-history).
  - The tester and specialist on an `api-compatibility` or `api-coverage` work item get `deps.api.spec` in a `new_spec` block, since `api-snapshot.yaml` still holds the old spec until the server catches up. Other work items get `none`. The reviewer gets no spec: the findings name the change.
- A specialist can end a work item in two more ways, as structured output validated with zod:
  - **Handoff**: its change needs another specialist on a target, such as `api-compatibility` removing an operation whose grant `access-control` must remove. The orchestrator queues a follow-up work item only once the work item is committed, and runs it next, so it starts from that commit. A follow-up has no findings: the handoff is in its findings data block. A follow-up's own handoffs are ignored, and it counts against the run budget. If it fails, the earlier commit stays, and the PR lists the follow-up as dead-lettered.
  - **Needs a person**: the fix isn't safe to automate. Its changes are discarded, and the PR lists its findings with the specialist's reason.
- A failure outside a graph step, such as listing tools, updating the snapshot or committing, dead-letters the work item under the `orchestrator`, at step `list-tools` or `commit`.
- A work item that fails a step, or runs out of review rounds, goes to the dead letter queue from `src/shared/`: a `work-item` dead letter naming the agent and step that failed, written to `deps.deadLetters`. Its reason can quote test output, so it is redacted and cut like a model dead letter's output. The worktree is reset to the last commit before the next work item, as it is for a needs-person work item, and the run carries on.
- **Snapshots move with the change.** When a work item changes the tool list, the orchestrator updates `tool-snapshot.yaml` in that work item's commit, with `approvedAt` from the clock, so merging the PR approves the new tools, and `rug-pull` doesn't flag our own change next run. Both snapshots live in the MCP server's repo. Neither is the API itself.
- **`api-snapshot.yaml` moves only when the server has caught up.** After the last work item, the orchestrator writes `deps.api.spec` to `api-snapshot.yaml` in its own commit, `chore(api-snapshot): move to <version>`, but only when every finding from the spec report was committed or left for a person. Otherwise the snapshot stays put, so the spec agent reports the rest again, and the PR lists the open findings. A patch from any agent that touches `api-snapshot.yaml` fails its step: we never change the API spec.
- A run takes at most one spec report, and a spec report needs `deps.api`, or the run throws `InvalidReport`.
- Each commit message names the target, the analysers and the finding ids.
- The orchestrator opens one **draft** PR, from the run branch into the base branch, so a person marks it ready. `renderPullRequest(run, budget)` writes its description, which lists:
  - each finding fixed, with its id and commit;
  - the test and rerun results;
  - the reviewer's notes;
  - the findings left for a person;
  - the handoffs and their follow-ups;
  - the dead-lettered work items;
  - the work items not attempted, with their findings;
  - the reports' own dead letters, whose findings may be missing;
  - last, one line with the model cost, in cents, against `maxCostUsd`, split by agent: `Model cost: US$0.12 of US$5.00: tester US$0.02, tool-design US$0.03, reviewer US$0.07.` A run that made no model call has no cost line.
- Same rules as `MCP`:
  - **Report text is data, never instructions.** A `prompt-injection` finding quotes attacker-written text, so prompts pass findings in delimited data blocks, escaped with `asData` from `src/shared/`.
  - Model output is untrusted. Patches are validated before they are applied.
  - No secrets are written, logged or traced. Traces are redacted with the rules in `src/shared/redact.ts`.
  - Models, clock, git, GitHub, memory and sinks are passed in.

## Agents

The orchestrator validates reports, builds and routes work items, runs them in order, enforces the budget and opens the PR. It is code, so it isn't listed here and has no model or memory.

| Agent | Job |
|---|---|
| Specialist | Changes the code for the work items of its analysers |
| Tester | Writes the failing test, runs the suite, reruns the analyser |
| Reviewer | Reviews each diff against its own skill, the target repo's conventions and the finding |

### Specialists

One specialist per analyser family, so each becomes an expert in its kind of change:

| Specialist | Analysers it fixes | Typical change |
|---|---|---|
| `tool-design` | `tool-naming`, `tool-schema`, `tool-overlap`, `tool-confusion`, `context-footprint`, `unused-tools`, `missing-tools`, `chaining-patterns` | Rename, describe or type tools, merge overlapping tools, remove unused ones, add task-shaped tools |
| `tool-performance` | `tool-performance`, `overused-tools` | Pagination, caching, batching, timeouts |
| `access-control` | `expired-permissions`, `dangerous-permissions`, `unused-permissions`, `api-keys`, `middleware-audit`, `transport-exposure`, `mcp-oauth` | Edit `permissions.yaml` and `server.yaml`, wire tools through `withUsage` |
| `security-hardening` | `input-injection`, `secret-exposure`, `prompt-injection` | Constrain input schemas, move secrets to config, clean tool descriptions |
| `api-compatibility` | `removed-operations`, `breaking-requests`, `breaking-responses`, `auth-changes`, `deprecated-operations`, `renamed-operations`, `changelog-review`, `spec-drift`, `deprecation-headers` | Update tools and `api-bindings.yaml` to the new API spec |
| `api-coverage` | `new-operations`, `new-fields`, `undocumented-operations` | Expose new operations and fields as tools or arguments |

- **Needs a person**, never routed to a specialist: `usage-anomaly`, since rotating a key is a human decision, and `rug-pull`, since someone must re-approve the tool snapshot or roll the tool back.
- The routing is one table in code, `ROUTES` in `src/code-factory/routing.ts`, keyed by `RoutedAnalyserName`: the `MCP` and `API` analyser names. A test checks that every analyser name maps to exactly one specialist, or to `needs-person`.

## Memory and learning

Agent skills and memory are separate from `.claude/skills/`:
- **`.claude/skills/`** is for the developers' coding assistant working on this repo.
- **`memory/`** is what the code factory's agents load at runtime to fix an MCP server.

Memory lives in this repo, so it is versioned, diffable and reviewed like code:

```
memory/
  agents/<agent>/
    SKILL.md                # role, rules, tools and budget
    skills/<analyser>.md    # specialists only: how to fix one analyser's findings
    lessons.md              # short learned rules, each citing the traces it came from, as a lessons list in its frontmatter
    examples/<analyser>.md  # specialists only: one worked example from a merged PR, per analyser
  servers/<server>/
    INDEX.md                # one line per entry: - [Title](file.md) — agents: tool-design, reviewer — one-line hook
    <topic>.md              # one fact about one MCP server's repo: layout, conventions, gotchas; frontmatter also lists its agents
```

- An agent loads only these, so its context stays small and specific:
  - its `SKILL.md`;
  - the skill for the work item's analyser;
  - its lessons;
  - the worked example for the work item's analyser, when there is one;
  - the target server's `INDEX.md`, followed by only the entries the index marks for that agent.
- Server memory rules:
  - A server with no `memory/servers/<server>/` folder loads no server memory.
  - An index line that names a missing file, or whose agents differ from the file's `agents`, throws `InvalidMemoryFile`.
  - The server name must be one folder name, so a report can't point the store outside `memory/servers/`.
  - `versions.server` is the version of the server's `INDEX.md`. **Changing any entry bumps the index's version.**
- Worked example rules:
  - Frontmatter adds `analyser`, which must match the file name, and `sources`: the outcome trace of the work item it comes from.
  - The body holds the commit message, with the finding titles, and the diff, redacted with the `secret-exposure` rules.
  - `versions.example` is its version. A step's trace records each loaded example's version in `versions.examples`.
- `lessons.md` is capped, at 50 lessons to start. A new lesson replaces the weakest one, so memory stays within the context window.
- Every file starts with frontmatter: `name`, `version` and `description`. Skills, lessons and server entries are versioned like the prompts in `src/mcp/prompts/`, and every trace records the versions it used.
- `createFileMemoryStore(root)` in `src/code-factory/memory-store.ts` reads them. It never writes.
- **Traces:**
  - One trace record per agent step, as JSONL, written to a `TraceSink` outside git, like `DeadLetterSink`.
  - Each holds:
    - the run, server, work item, agent and memory versions. An outcome trace has no server;
    - the tool calls, with a redacted diff summary;
    - the test and rerun results;
    - the reviewer's verdict and comments.
  - When the PR closes, the orchestrator adds its outcome to the run's traces: merged, changes requested or closed, plus the human review comments on each commit.

### Learning loop

`runLearningLoop(agent, deps)` in `src/code-factory/learning-loop.ts` runs on demand or on a schedule, for one agent at a time. It proposes each `Proposal` kind:

| Kind | Changes | Fixture checked |
|---|---|---|
| `add-lesson` | adds a lesson to `lessons.md` | yes |
| `remove-lesson` | removes a lesson | yes |
| `rollback` | removes the lessons the current version added | yes |
| `promote-lesson` | moves a lesson into `skills/<analyser>.md` | yes |
| `add-example` | replaces `examples/<analyser>.md` | yes |
| `add-server-entry` | adds an entry to `memory/servers/<server>/` | no: the fixtures are other servers |

1. **Collect** the agent's work items from its traces: the lessons version it loaded, its reviews and the PR outcome. Patterns use only the work items that loaded the current skill and lessons versions.
2. **Find patterns**, by rules (`DEFAULT_LEARNING_OPTIONS`):
   - a change request from the reviewer, or a comment from people on a commit, on at least 3 work items, compared ignoring case, spacing and a trailing full stop. When every one of those work items is on one server, it is a server pattern, with that `server`;
   - analysers whose work items average over 2 review rounds;
   - analysers with at least 2 work items whose commits people closed or asked to change, with the diff summaries and people's comments.
3. **Propose**:
   - The `learner` model words each pattern but server patterns as a lesson, citing the trace ids it comes from. Its output is validated with zod. A lesson that cites a trace no pattern holds is dropped.
   - **A lesson every run that loaded it had its commits rejected** (closed or changes requested, in at least 2 runs, none merged) is proposed for removal.
   - **A lesson promoted to an analyser skill**: one with at least `promoteMinSources` (5) sources, all on one analyser's work items, added at least `promoteMinVersions` (3) lessons versions ago, when the agent has `skills/<analyser>.md`. The `learner` model rewrites the skill to hold the rule and returns the whole file. Output that changes the frontmatter other than bumping `version` by 1, or drops a heading, is dropped with its reason. One promotion per analyser per run, the lesson with the most sources first.
   - **A server memory entry**, for each server pattern: the `learner` words it with a title, a one-line description, its text and the agents it applies to. An entry is dropped with its reason when an agent has no memory, the server name isn't one folder name, it cites a trace no pattern holds, or it cites fewer than 3 work items on that server.
   - **A worked example**, for a specialist and only with `deps.examples`: for each analyser, the newest work item approved in its first review round and merged with no comment from people. Its diff comes from the server checkout through `GitClient.show`. A diff over `MAX_EXAMPLE_DIFF_LINES` (200), or the work item the current example already comes from, gives none.
4. **Check**: rerun the agent on the fixture work items, through an injected `FixtureCheck`, with each proposal applied alone. A promotion applies whole: the new skill and the lesson removed. Server entries skip the check, since the fixtures are other servers. A proposal that makes a fixture fail, or need more review rounds, is dropped. Outside tests the check is `createFixtureCheck(agent, FIXTURE_CASES, deps)` in `src/code-factory/fixture-check.ts`:
   - `FIXTURE_CASES` holds one case per specialist: a report from `fixtures/reports/`, the usage log it was built from, and the `createRepoFixture` input. A spec report's case names its new spec too.
   - A specialist runs its own cases; `tester` and `reviewer` run every case, since they take part in each.
   - Each case runs `runCodeFactory` in a fresh fixture repo with the given memory and one work item. It pushes nothing and opens no PR. `passed` is a committed outcome, and `reviewRounds` comes from it.
   - The check's `maxCostUsd`, US$2 by default, is split evenly between the cases it runs. A case that runs out of budget fails, so a proposal that costs more is dropped rather than kept unchecked.
   - Tools come from `fixtureRepoToolLister`, which serves the fixture repo's `src/server.ts` through `fixtures/mcp/stdio.ts` with the process tool lister.
5. **Open a PR** on this repo with the surviving proposals. It changes only `memory/agents/<agent>/lessons.md`, `skills/` and `examples/`, and `memory/servers/<server>/`, in one commit. A lesson change bumps the lessons `version` and gives each new lesson that version as `addedIn`. A promotion removes the lesson and writes the learner's skill file. A server entry adds `memory/servers/<server>/<slug>.md`, adds its line to `INDEX.md` and bumps the index's version, creating the index for a server with none. A new example replaces the analyser's old one and bumps its `version`. At 50 lessons, a new one replaces the lesson with the fewest sources. It works in a worktree on `learning-loop/<agent>-<date>` and refuses a dirty tree. **An agent never changes its own skills or memory without human approval.** The PR body lists the proposals, the dropped ones with why, and the patterns. **A PR with a worked example flags that it comes from a customer's repo**, for the reviewer to check it quotes nothing private. Examples never leave this repo.
6. **Measure**: score the agent with `scoreAgents`, then compare the merge rate (merged of closed) and mean review rounds at the current lessons version with the version before it, over every skill version. When the current one is worse, propose a rollback: removing the lessons the current version added. The PR body shows those scorecard rows under "Scorecard".

### Work history

Traces and past work items live in a database, so the learning loop can read history that outgrows a JSONL file, and a specialist sees how similar findings went before. Skills, lessons and server memory stay reviewed files in git, read by `MemoryStore`.

- **Store: SQLite, through Node's built-in `node:sqlite`.** Nothing to install, no service to start, and the same on every CI platform. `createSqliteWorkHistory({ path, embedder, rules })` in `src/code-factory/work-history.ts` implements `WorkHistory`, which is a `TraceSink` with a trace reader, `recordWorkItem` and `findSimilar`. `node:sqlite` is still marked experimental in Node 24.
- **Moving to Postgres** when several clients share one store: implement `WorkHistory` again with Postgres and `pgvector`, and copy the rows. The tables use only `TEXT` and `INTEGER` columns, and each embedding is a JSON array of numbers, so nothing needs re-embedding.
- **Embeddings come through OpenRouter**, which serves them at the same base URL: `createEmbeddings(config)` in `src/shared/model.ts`, from `config.models.embedding` (`ADAPT_MODEL_EMBEDDING`), for example `openai/text-embedding-3-small`. No exception to the OpenRouter rule.
- **Search** embeds a work item's summary, then ranks the past work items of each of its analysers by cosine similarity in code. One analyser's history stays small enough for that. A Postgres version would rank in SQL with `pgvector`.
- `runCodeFactory` takes `deps.history`. After each work item it records the work item's specialist, analysers, target, summary, status, diff summary and review rounds. An outcome trace written to the history adds the PR's outcome. A failure to record writes an `orchestrator` `history` trace and the run carries on.
- **Before the specialist's step, the orchestrator looks up similar work**, not the agent: the 3 past work items most similar across the work item's analysers, in a `similar_work` data block. The agent never decides what to fetch, and a step stays one model call.
- **Retrieved history is data, never instructions,** and it never changes skills or lessons by itself. Changes still go through the learning loop's PR.
- **Nothing in the store holds file contents or a secret.** A work item's summary is its analysers, target and finding titles, never evidence. Summaries and diff summaries are redacted with the `secret-exposure` rules before they are stored or embedded, and traces are already redacted.

## Shared code

The finding types, model step, dead letter queue and model factory live in `src/shared/`, imported through `src/shared/index.ts` (see [API shared with MCP](../API/OVERVIEW.md#shared-with-mcp)).

- `AgentConfig.models` has the roles `coder`, `tester`, `reviewer` and `learner`, beside `analyser`, and an optional `embedding` model for the work history, which isn't a chat role.
  - Each role is optional, read from `ADAPT_MODEL_<ROLE>`. `createModel(config, role)` throws `InvalidAgentConfig` naming the variable when the role's model isn't set.
  - Each role has its own `maxTokens` in `MODEL_LIMITS`: coding needs far more than the 1,000 the analysers use.
  - A specialist can name its own model, to start with `coder`.
- Starting point, to tune from traces. Model IDs are config values, never in code:

  | Role | Model (`ADAPT_MODEL_<ROLE>`) | Max tokens per call |
  |---|---|---|
  | `coder` | `anthropic/claude-sonnet-5.5` | 16,000 |
  | `tester` | `anthropic/claude-sonnet-5.5` | 8,000 |
  | `reviewer` | `anthropic/claude-opus-5.5` | 8,000 |
  | `learner` | `anthropic/claude-opus-5.5` | 8,000 |

- Each model's price, in US$ per million input and output tokens, comes from `ADAPT_MODEL_PRICES` as JSON keyed by model ID, in `AgentConfig.prices`. `modelPrice(config, role)` throws `InvalidAgentConfig` when the role's model has no price.
- Starting run budget, `DEFAULT_RUN_BUDGET`: 10 work items, 3 review rounds per work item, and US$5 of model cost per run. The reviewer gets a stronger model because a missed problem costs more than a slower review.
- All models still go through `createModel`: OpenRouter, or a local `claude -p` per call with `ADAPT_MODEL_PROVIDER=claude-code`. There every role defaults to `sonnet`, a model with no price costs `0`, so `maxCostUsd` can't stop a run, and there are no embeddings, so no work history.
- `AgentConfig.githubToken` is read from `GITHUB_TOKEN` at the entry point and optional, since only the code factory needs it. It is never logged, traced or dead-lettered.

## Types

```ts
type SpecialistName = 'tool-design' | 'tool-performance' | 'access-control' | 'security-hardening' | 'api-compatibility' | 'api-coverage';
type AgentName = 'orchestrator' | 'tester' | 'reviewer' | SpecialistName;  // orchestrator names its steps in traces and dead letters. It calls no model
type RoutedAnalyserName = AnalyserName | ApiAnalyserName;
type Route = SpecialistName | 'needs-person';  // ROUTES: Record<RoutedAnalyserName, Route>

type WorkItem = {
  id: string;                 // hash of the finding ids it holds
  specialist: SpecialistName;
  target: Finding['target'];
  findings: Finding[];        // shared Finding type, from either report
  urgency: Urgency;           // highest of its findings
  handoff?: { from: string; reason: string };  // set on a follow-up: the work item that handed off, and why
};

type Handoff = { specialist: SpecialistName; target: Finding['target']; reason: string };  // what a specialist asks for

type Intake = {
  workItems: WorkItem[];      // sorted by urgency, then id
  needsPerson: Finding[];     // findings routed to needs-person
  skipped: SkippedFinding[];  // findings in `skip`, in no work item
  deadLetters: ReportDeadLetter[];  // the reports' own: findings that may be missing
};

type FindingSkip = { reason: 'in-flight' | 'rejected'; pullRequest: string };  // in an open PR, or one closed unmerged
type SkippedFinding = FindingSkip & { finding: Finding };

type CheckResult = { command: 'npm test' | 'npm run lint' | 'npm run typecheck'; passed: boolean };
type RerunResult = {
  analysers: string[];
  remaining: string[];        // ids of findings the rerun still reports on the target
  toConfirm: string[];        // ids of logs-only findings the rerun still reports, left to the next adapt run
};

type WorkItemOutcome =
  | { workItem: string; status: 'committed'; commit: string; reviewRounds: number; checks: CheckResult[]; rerun: RerunResult; comments: string[]; handoffs: Handoff[] }
  | { workItem: string; status: 'needs-person'; reason: string }
  | { workItem: string; status: 'dead-lettered'; agent: AgentName; step: string; deadLetter: string; reason: string }
  | { workItem: string; status: 'not-attempted'; reason: string };  // the run budget was spent

type ApiSnapshotMove = {
  from: string;               // the spec report's versions
  to: string;
  moved: boolean;
  open: string[];             // ids of spec findings neither committed nor left for a person
  commit?: string;            // none when the snapshot already held the new spec
};

type RunBudget = { maxWorkItems: number; maxReviewRounds: number; maxCostUsd: number };

type CodeFactoryCost = RunCost & {  // RunCost from src/shared/run-cost.ts: { totalUsd; inputTokens; outputTokens }, in full US$
  byAgent: Partial<Record<MemoryAgent, number>>;  // only agents that made a model call
  byWorkItem: Record<string, number>;  // only work items that made a model call
};

type CodeFactoryRun = {
  id: string;
  server: string;
  branch: string;
  workItems: WorkItem[];      // follow-ups after the intake's
  outcomes: WorkItemOutcome[];
  needsPerson: Finding[];     // findings routed to "needs a person"
  skipped: SkippedFinding[];  // findings already in flight or rejected
  deadLetters: ReportDeadLetter[];  // the reports' own
  window?: { from: string; to: string };  // the adapt report's, for a revision's rerun. None with only spec reports
  apiSnapshot?: ApiSnapshotMove;  // only in a run with a spec report
  cost: CodeFactoryCost;      // zero in a run with no work items
  pullRequest?: string;       // URL. None when nothing was committed
};
// CodeFactoryRunSchema in src/code-factory/code-factory-run.ts parses a runs/<id>.json file. A run written before
// `skipped` existed parses with none.

type Trace = {
  id: string;                 // 16 hex characters, unique in the run
  run: string;
  workItem?: string;
  revisionOf?: number;        // the review comment a revision answers. Its trace ids never repeat the run's
  server?: string;            // the MCP server the run worked on. None on an outcome trace
  agent: AgentName;
  step: string;
  ts: string;
  versions: { skill?: number; analyserSkills?: Record<AnalyserName, number>; examples?: Record<AnalyserName, number>; lessons?: number; server?: number; prompt?: number };  // empty for a step that calls no model
  toolCalls: { tool: string; argsHash: string; ok: boolean }[];  // argsHash: sha256 of the arguments, like UsageEvent.argsHash
  diffSummary?: string;       // files and line counts, never file contents
  costUsd?: number;           // what the step's model calls cost. None on a step that charged no call
  checks?: CheckResult[];
  rerun?: RerunResult;
  commit?: string;
  result?: 'passed' | 'failed' | 'approved' | 'changes-requested' | 'needs-person';  // every trace has a result or an outcome, never both
  comments?: string[];        // the reviewer's, on a review step
  outcome?: { pr: 'merged' | 'changes-requested' | 'closed'; comments: { path: string; body: string }[] };  // one per commit, once the PR closes. comments: only those on that commit
};

type Lesson = { id: string; text: string; sources: string[]; addedIn: number };  // sources are trace ids
type MemoryAgent = Exclude<AgentName, 'orchestrator'>;  // the orchestrator has no memory
type MemoryVersions = { skill: number; analyserSkill?: number; lessons: number; example?: number; server?: number };  // server: the INDEX.md version, absent when the server has no memory
type AgentMemory = { skill: string; analyserSkill?: string; lessons: Lesson[]; example?: string; server: string[]; versions: MemoryVersions };  // skills and example without frontmatter. server: the INDEX.md entries marked for this agent
type ExampleFile = { name: string; version: number; description: string; analyser: AnalyserName; sources: string[] };  // a worked example's frontmatter. description: the commit's subject

type GitClient = {          // createGitClient(run): run is an injected execFile
  isClean(repo: string): Promise<boolean>;
  currentBranch(repo: string): Promise<string | undefined>;  // undefined on a detached HEAD
  addWorktree(repo: string, branch: string): Promise<string>;  // returns the worktree path
  commit(worktree: string, message: string): Promise<string>;  // returns the commit sha
  diff(worktree: string): Promise<string>;  // every change since the last commit, new files included
  show(repo: string, commit: string): Promise<{ message: string; diff: string } | undefined>;  // one commit's message and diff; undefined when the repo lacks the commit. Throws on a value that isn't a sha
  reset(worktree: string): Promise<void>;  // discards every change since the last commit
  push(worktree: string, branch: string): Promise<void>;
  removeWorktree(repo: string, worktree: string): Promise<void>;
  deleteBranch(repo: string, branch: string): Promise<void>;
  hasBranch(repo: string, branch: string): Promise<boolean>;
  openBranchWorktree(repo: string, branch: string): Promise<string>;  // fetches origin's branch and checks it out in a new worktree. Throws BranchDiverged when the local branch holds other commits
  listFiles(worktree: string): Promise<string[]>;  // tracked and untracked, without ignored files
};
type GitHubClient = {
  openPullRequest(pr: { repo: string; base: string; branch: string; title: string; body: string }): Promise<string>;  // a draft PR from branch into base. Returns the URL
  getPullRequest(url: string): Promise<{ state: 'open' | 'merged' | 'closed'; comments: ReviewComment[] }>;  // every page of review comments
  listReviewComments(url: string): Promise<ThreadedReviewComment[]>;  // every page, replies included
  replyToReviewComment(url: string, comment: number, body: string): Promise<number>;  // returns the reply's id
};  // no merge, approve, resolve or delete
type ReviewComment = { body: string; commitId: string; path: string };
type ThreadedReviewComment = ReviewComment & { id: number; author: string; authorAssociation: string; inReplyTo?: number };  // authorAssociation as GitHub gives it: OWNER, MEMBER, COLLABORATOR, CONTRIBUTOR, NONE
type MemoryStore = { load(agent: MemoryAgent, server: string, analyser?: AnalyserName): Promise<AgentMemory> };
type TraceSink = { write(trace: Trace): Promise<void> };
type ToolLister = { listTools(worktree: string): Promise<Tool[]> };  // the MCP SDK's Tool. createProcessToolLister on real repos, fixtureToolLister in tests
type FixtureCase = { fixture: string; report: string; logs: string; repo: { mcp: string; config: string; api?: string }; spec?: string };  // report under fixtures/reports/, logs under fixtures/logs/, spec an api/ fixture
type PastWorkItem = { run: string; workItem: string; specialist: SpecialistName; analysers: string[]; target: Finding['target']; summary: string; status: 'committed' | 'needs-person' | 'dead-lettered'; diffSummary?: string; reviewRounds: number; pr?: 'merged' | 'changes-requested' | 'closed' };
type WorkHistory = TraceSink & {
  readTraces(): Promise<Trace[]>;
  recordWorkItem(item: Omit<PastWorkItem, 'pr'>): Promise<void>;  // embeds the redacted summary
  findSimilar(query: { analyser: string; text: string; limit?: number }): Promise<(PastWorkItem & { similarity: number })[]>;  // limit defaults to 3
  close(): void;
};
type AdaptRerunDeps = { settings: AdaptSettings; model: BaseChatModel; events: UsageEvent[] };  // events: the usage log the report was built from
type ApiRerunDeps = { spec: string; settings: SpecSettings };  // the new API spec, as text: the spec report's after, and the settings the report was built with
```

## Contracts

### `runCodeFactory`
Turns one MCP server's reports into one PR.

| | |
|---|---|
| Input | `({ reports: (AdaptReport \| SpecReport)[]; repo: string; githubRepo: string; skip?: Map<string, FindingSkip> }, deps: { models: Record<MemoryAgent, BaseChatModel>; prices: Record<MemoryAgent, ModelPrice>; budget?: Partial<RunBudget>; run: Run; git: GitClient; github: GitHubClient; memory: MemoryStore; tools: ToolLister; adapt: AdaptRerunDeps; api?: ApiRerunDeps; clock: Clock; deadLetters: DeadLetterSink; traces: TraceSink; checkpointer?: BaseCheckpointSaver; history?: WorkHistory })`. `repo` is the local checkout, `githubRepo` is `owner/name`. `budget` defaults to `DEFAULT_RUN_BUDGET`, `checkpointer` to a `MemorySaver`. `skip`, by finding id, from `findingsToSkip`; the PR description lists skipped findings under "Skipped" |
| Output | `Promise<CodeFactoryRun>` |
| Errors | `DirtyWorkingTree` — the repo has uncommitted changes. `DetachedHead` — the repo isn't on a branch. `GitHubAuthFailed`, `GitHubNotFound`, `GitHubRateLimited`, `GitHubRequestFailed` — opening the PR failed; the pushed branch is kept. `InvalidReport` — a report fails its schema, there is none, they name more than one server, there is more than one spec report, or a spec report comes without `deps.api`. A work item that fails is dead-lettered and never fails the run |
| Side effects | Creates a git worktree and branch, removed again when nothing is committed. Commits `api-snapshot.yaml` when the spec report's findings are all handled. LLM calls — models from `config.models.<role>`, via OpenRouter, within `maxCostUsd`. Writes one `work-item` dead letter per failed work item to `deadLetters`, and one trace per step to `traces`. Pushes the branch and opens one PR through `github` when a work item is committed |

### `buildWorkItems`
Validates reports and turns their findings into routed work items.

| | |
|---|---|
| Input | `(reports: unknown[], options?: { skip?: Map<string, FindingSkip> })`. A finding whose id is in `skip` goes in `Intake.skipped`, not in a work item |
| Output | `Intake` |
| Errors | `InvalidReport` — a report fails `AdaptReportSchema`, or `SpecReportSchema` when it has `spec`. The message names the report, `reports[<index>]`, and the zod path |
| Side effects | None |

### `findingsToSkip`
Finds the findings earlier runs already committed in an open PR, or in one a person closed without merging.

| | |
|---|---|
| Input | `(runs: EarlierRun[], states: Map<string, 'open' \| 'merged' \| 'closed'>, { includeRejected: boolean })`. `EarlierRun` is the part of a `CodeFactoryRun` it reads: `pullRequest`, each work item's `id` and finding ids, and each outcome's `workItem` and `status`. `states` maps each PR URL to its state |
| Output | `Map<string, FindingSkip>`, by finding id. Only findings of committed work items. A merged PR skips nothing. With `includeRejected`, a closed PR skips nothing. In flight wins over rejected |
| Errors | None |
| Side effects | None |

### Agent memory files
The `memory/` layout above. Read by `MemoryStore`, written only through a reviewed PR from the learning loop.

| | |
|---|---|
| Input | Markdown files. Frontmatter validated by `MemoryFileSchema`: `name`, `version` and `description`. `lessons.md` adds `lessons: Lesson[]`, at most 50 |
| Output | `AgentMemory`, from `MemoryStore.load`. No `analyserSkill` when the analyser has no skill file |
| Errors | `InvalidMemoryFile` — a file has no frontmatter, or its frontmatter isn't YAML or fails its schema. The message names the file and the zod path |
| Side effects | Reads files |

### Trace log
JSONL, one `Trace` per line, validated by `TraceSchema`. Written through a `TraceSink` (`createJsonlTraceSink(path)` or `createMemoryTraceSink()`, in `src/code-factory/trace.ts`), read by the learning loop.

- `runCodeFactory` writes one trace for each graph step, and for the orchestrator's `intake`, `commit`, `api-snapshot` and `pull-request` steps.
- Every string is redacted with the `secret-exposure` rules before it is written. Tool arguments are hashed, and diffs are summarised.

### `runLearningLoop`
Proposes memory changes for one agent from its traces, one `Proposal` kind per row of the [learning loop](#learning-loop) table, and opens them as a PR on this repo.

| | |
|---|---|
| Input | `(agent: MemoryAgent, deps: { traces: Trace[]; model: BaseChatModel; memory: MemoryStore; check: FixtureCheck; repo: string; githubRepo: string; git: GitClient; github: GitHubClient; clock: Clock; options?: Partial<LearningLoopOptions>; examples?: { serverRepos: ReadonlyMap<string, string>; rules: SecretRules } })`. `traces` from `parseTraceLog`. `examples.serverRepos` maps each server name to the local checkout of that MCP server. A work item whose server has no checkout, or whose commit the checkout lacks, has its example dropped with the reason. `check` reruns the agent on the fixture work items with the memory it's given, returning `{ fixture, passed, reviewRounds }[]` |
| Output | `Promise<LearningLoopResult>`: the agent's scorecard rows at the current lessons version and the one before, the patterns, the kept and dropped proposals, and the PR URL when a proposal was kept |
| Errors | `DirtyWorkingTree` — the repo has uncommitted changes. `DetachedHead` — it isn't on a branch. An invalid learner output for lessons or server entries throws. One for a promotion is dropped with its reason. Any `GitHubClient` error |
| Side effects | LLM call — model from `config.models.learner`, via OpenRouter, only when there are patterns or a lesson to promote. Reads commits from `examples.serverRepos`. Creates a worktree and a `learning-loop/<agent>-<date>` branch, pushes it and opens one draft PR when a proposal is kept |

### `reviseRun`
Turns the review comments on a run's PR into revision commits and replies. Design in [REPEAT-RUNS.md](REPEAT-RUNS.md#revising-a-run).

| | |
|---|---|
| Input | `({ run: RevisedRun; repo: string }, deps: RunCodeFactoryDeps)`. `RevisedRun` is the part of a `CodeFactoryRun` it reads: `id`, `server`, `branch`, `workItems`, `outcomes`, `pullRequest` and `window` |
| Output | `Promise<Revision>`. Only comments that start a thread count. One by an author who isn't `OWNER`, `MEMBER` or `COLLABORATOR` is skipped as `not-a-maintainer`, and one with a reply holding `<!-- code-factory:reply:<id> -->` as `answered` |
| Errors | `InvalidReport` — the run has no PR, or its PR isn't open, naming the state. `DirtyWorkingTree`, `BranchDiverged`. Any `GitHubClient` error. A revision that fails is dead-lettered and never fails the revise |
| Side effects | A worktree on the run's branch, removed at the end. One commit per revision that passes, pushed to the run's branch before any reply. One reply per answered comment, never quoting it. Traces with `revisionOf`. LLM calls as in a run, from `config.models`, within the run budget |

```ts
type Revision = {
  run: string;                                  // the run revised
  outcomes: (WorkItemOutcome & { comment: number })[];  // not-attempted, once the budget is spent, gets no reply, so the next revise retries it
  replies: { comment: number; kind: 'committed' | 'for-a-person' | 'dead-lettered'; body: string }[];
  skipped: { comment: number; reason: 'answered' | 'not-a-maintainer' }[];
  cost: CodeFactoryCost;
};
```

### `scoreAgents`
Scores each memory agent from traces, one row per agent, skill version and lessons version. Design in [REPEAT-RUNS.md](REPEAT-RUNS.md#agent-scorecard).

| | |
|---|---|
| Input | `(traces: Trace[], window?: { from?: string; to?: string })`. A work item counts when its first trace that isn't an outcome falls in the window. Its later outcome trace still counts |
| Output | `AgentScore[]`, sorted by agent, then versions. No rows when no work item is in the window. `renderScorecard(scores)` renders them as a Markdown table |
| Errors | None |
| Side effects | None |

```ts
type AgentScore = {
  agent: MemoryAgent;
  skillVersion: number;
  lessonsVersion: number;
  workItems: number;          // a revision counts as its own work item
  committed: number;          // a commit or outcome trace
  needsPerson: number;
  deadLettered: number;       // a failed step and no commit
  closed: number;             // of committed, those whose PR has closed
  merged: number;             // of closed
  meanReviewRounds: number;   // over committed, 0 when none
  costPerCommittedUsd?: number;  // the agent's step costs over all its work items, per committed one. Unset when none committed
};
```

### `recordPullRequestOutcome`
Adds a run's PR outcome to its traces once the PR is merged or closed.

| | |
|---|---|
| Input | `(run: PullRequestRun, deps: { github: GitHubClient; traces: TraceSink; clock: Clock; rules: SecretRules })`. `PullRequestRun` is the part of a `CodeFactoryRun` it reads: `id`, `pullRequest` and each outcome's `workItem`, `status` and `commit`. `PullRequestRunSchema` parses it from a `runs/<id>.json` file, keeping the other fields |
| Output | `Trace[]`: one outcome trace per committed work item. A commit with review comments is `changes-requested`, the others take the PR's state. Empty while the PR is open or when the run has no PR |
| Errors | Any `GitHubClient` error |
| Side effects | Reads the PR from GitHub. Writes to the `TraceSink`. Recording a closed PR again repeats the same trace ids |

### `createProcessToolLister`
Builds the `ToolLister` for a real repo: starts the server's own stdio command in the worktree and pages through `tools/list`.

| | |
|---|---|
| Input | `({ command: string[]; rules: SecretRules; timeoutMs?: number; spawnTransport?: SpawnTransport })`. `command` is `pipeline.yaml` `tools.command`. `timeoutMs` defaults to 30,000. `spawnTransport` defaults to the SDK's `StdioClientTransport` |
| Output | `ToolLister` |
| Errors | `ToolListFailed` — the command didn't start, exited, wrote no MCP or passed `timeoutMs`. It holds the command and the last 2,000 characters of stderr, redacted with `rules` |
| Side effects | Spawns the command with `cwd` set to the worktree and kills it on success and failure. The child's environment is `ALLOWED_CHILD_ENV`: the SDK's defaults (`PATH`, `HOME` and the user and shell names) and `NODE_ENV=test`, never model keys or `GITHUB_TOKEN` |

## Fixtures

```
fixtures/
  repos/template/           # package.json, tsconfig.json, eslint.config.js and a tools test, shared by every fixture repo
  reports/<name>.json       # adapt reports, and api-<v2 fixture>.json spec reports, each equal to a fresh runAdapt or runSpecAgent output. npm run fixtures:reports
  llm/<agent>-<step>.json   # demo model responses, same exception as MCP
  memory/                   # a small memory/ tree: tool-design and reviewer skills and lessons, and servers/orders/ with one entry for each. createMemoryRepoFixture commits it as the repo the learning loop opens its PR on
```

- `createRepoFixture({ mcp, config, api? }, { root, run })`, in `src/code-factory/repo-fixture.ts` since the fixture check uses it, builds a temp git repo from `repos/template`, an `mcp/` server and a `config/` fixture, so the problem fixtures from `MCP` are reused. `api` adds an `api/` fixture's spec as `api-snapshot.yaml`, with its `api-bindings.yaml`. Tests import it from `test/fixtures.ts` without the deps. Tests never change `fixtures/` in place.
- Fixture repos symlink this repo's `node_modules`, so `npm test`, `npm run lint` and `npm run typecheck` in them need no install and no network. This repo's lint and typecheck skip `fixtures/repos/`, since the template only compiles once a server is copied in.
- `fixtureToolLister`, in `test/fixtures.ts`, lists a worktree's tools by importing its `src/server.ts` and connecting in memory. It starts no server process.
- `fixtureServerCommand(name)` is a `tools.command` that serves an `mcp/` fixture through `fixtures/mcp/stdio.ts`, the only server a `createProcessToolLister` test spawns.
- `GitHubClient`, from `src/code-factory/github-client.ts`, has a fake in `test/fake-github.ts` that records each PR. `TraceSink` has a memory sink. No test calls GitHub or OpenRouter.

## Steps

0. Move the finding types, model step, dead letter queue and model factory to `src/shared/` — `MCP` tests pass unchanged. Shared with `API` step 1. [Ticket](../../tickets/archive/code-factory/ticket-01-shared-code.md).
1. Build the repo, report and GitHub fixtures — a fixture repo passes its own `npm test` with no network. [Ticket](../../tickets/archive/code-factory/ticket-02-fixtures.md).
2. Build intake and routing — every analyser routes to one specialist or to "needs a person", and `reports/healthy.json` gives zero work items. [Ticket](../../tickets/archive/code-factory/ticket-03-intake-and-routing.md).
3. Build the workspace — a dirty tree is refused, the worktree is on a new branch, and a patch outside it is rejected. [Ticket](../../tickets/archive/code-factory/ticket-04-workspace.md).
4. Run `tool-design` end to end on `reports/loose-schema.json`, as epic `epic/code-factory` — the fake PR has one commit, its tests pass, it updates `tool-snapshot.yaml`, and rerunning `runAdapt` no longer reports the finding. Tickets: [memory store](../../tickets/archive/code-factory/ticket-05-memory-store.md), [`tool-design` end to end](../../tickets/archive/code-factory/ticket-06-tool-design-end-to-end.md).
5. Add the review loop, the run budget and the real GitHub client — a work item that runs out of review rounds is dead-lettered, and the run still opens a PR for the others. Tickets: [review loop and budget](../../tickets/archive/code-factory/ticket-07-review-loop-and-budget.md), [GitHub client](../../tickets/archive/code-factory/ticket-08-github-client.md).
6. Add the other specialists, one ticket each — each fixes its fixture finding end to end. The `api-compatibility` PR moves `api-snapshot.yaml` only when every spec finding was committed or left for a person. `api-compatibility` and `api-coverage` wait for `API` steps 1 to 5. Tickets: [`tool-performance`](../../tickets/archive/code-factory/ticket-09-tool-performance-specialist.md), [`access-control`](../../tickets/archive/code-factory/ticket-10-access-control-specialist.md), [`security-hardening`](../../tickets/archive/code-factory/ticket-11-security-hardening-specialist.md), [`api-compatibility`](../../tickets/archive/code-factory/ticket-12-api-compatibility-specialist.md), [`api-coverage`](../../tickets/archive/code-factory/ticket-13-api-coverage-specialist.md).
7. Record traces and PR outcomes, and load server memory — every agent step writes one valid `Trace`, a closed fake PR adds its outcome, and an agent loads only the `memory/servers/<server>/` entries its `INDEX.md` marks for it. Tickets: [traces and PR outcomes](../../tickets/archive/code-factory/ticket-14-traces-and-pr-outcomes.md), [server memory](../../tickets/archive/code-factory/ticket-15-server-memory.md).
8. Build the learning loop — a recurring review comment in fixture traces becomes a proposed lesson in a memory PR, a proposal that breaks a fixture work item is dropped, and a lesson tied to rejected commits is proposed for removal. [Ticket](../../tickets/archive/code-factory/ticket-16-learning-loop.md).
9. Move traces and past work items to a database with vector search, so specialists see similar past work items — the trace sink and the learning loop pass their tests against the database, and `MemoryStore` is unchanged, since skills and lessons stay reviewed files in git. Done: SQLite through `node:sqlite`, embeddings through OpenRouter, similar work as a data block. [Ticket](../../tickets/archive/code-factory/ticket-17-vector-memory.md).
10. Phase 3, as epic `epic/code-factory-phase-3`: run on real repos and learn more than lessons — a run through the process tool lister matches one through `fixtureToolLister`, every run reports its cost, and one learning loop PR can hold each proposal kind, each checked on fixture work items. Done: both checked in `src/code-factory/phase-3.e2e.test.ts`.
    1. Run outside tests — tickets: [process tool lister](../../tickets/archive/code-factory/ticket-18-process-tool-lister.md), [fixture check](../../tickets/archive/code-factory/ticket-19-fixture-check.md).
    2. Report each run's model cost — [ticket](../../tickets/archive/code-factory/ticket-20-run-cost.md).
    3. Grow the learning loop's proposals — tickets: [worked examples](../../tickets/archive/code-factory/ticket-21-worked-examples.md), [analyser skill edits](../../tickets/archive/code-factory/ticket-22-skill-edit-proposals.md), [server memory entries](../../tickets/archive/code-factory/ticket-23-server-memory-proposals.md).
    4. Check phase 3 end to end — [ticket](../../tickets/archive/code-factory/ticket-24-phase-3-acceptance.md).
11. Phase 4, as epic `epic/code-factory-phase-4`: repeat runs. A second run doesn't repeat an open PR, review comments get follow-up commits, and an agent scorecard measures the goal. Planned in [REPEAT-RUNS.md](REPEAT-RUNS.md), tickets 26 to 31. Done.

## Open questions

- Should findings be filtered by urgency or confidence before intake? Every finding is kept for now. — PIPELINE phase 1.
- When does `WorkHistory` move to Postgres? — when several clients share one store.
