# CODE-FACTORY

The code factory turns adapt reports and spec reports into one reviewed pull request on an MCP server's repo. An orchestrator splits the findings into work items, specialist coding agents make the changes, and tester and reviewer agents check them. It opens the PR and never merges it.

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
- Out: changing the API — as in `API`, the MCP server adapts to the API, never the other way round.
- Out: findings that need a person, such as rotating a key after `usage-anomaly`, or judging whether a `rug-pull` was malicious — the PR description lists them, unchanged.
- Out: a database with vector search for memory — files in git are enough to start. See open questions.

## Design

```
 adapt report    spec report
       └────┬─────────┘
            ▼
      orchestrator ── validates, groups findings into work items, routes them
            │
   ┌────────┼────────┐            one graph per work item, in a git worktree
   ▼        ▼        ▼
 tester → specialist → tester → reviewer ──► commit, or dead letter
   └────────┼────────┘
            ▼
      orchestrator ──► one PR on the MCP server's repo
            │
  traces ───┴──► learning loop ──► PR to the agent's skills and memory
```

- The code factory runs after an adapt run or a spec agent run, on a schedule or on demand.
- **The orchestrator never trusts a report.** It parses each one with `AdaptReportSchema` or the spec report schema. It drops findings below a minimum urgency and confidence. It groups related findings on one target into one work item, and routes each work item to one specialist by analyser.
- Work items run in urgency order, `critical` first, within a run budget: maximum work items, maximum model cost, and maximum review rounds per work item.
- **The workspace refuses a dirty working tree** and works in a git worktree on a new branch, `code-factory/<server>-<date>`. It never touches the current branch.
- Agents only get sandboxed tools:
  - read and search files in the worktree;
  - apply a patch to the worktree, rejected outside it or over a size limit;
  - run allowlisted commands: `npm test`, `npm run lint`, `npm run typecheck`.
  - No other shell or network access. The orchestrator alone calls GitHub, through an injected `GitHubClient`.
- Each work item runs as a LangGraph.js graph with checkpoints, so a run can resume after a crash:
  1. The tester writes a failing test that shows the finding.
  2. The specialist changes the code until that test passes.
  3. The tester runs the full suite, then reruns the analyser that raised the finding, through `runAdapt` or `runSpecAgent`. The finding must be gone, and no new finding may appear on the same target.
  4. The reviewer checks the diff against the `review` skill conventions and the finding. It approves, or asks for changes and sends the work item back to step 2.
- A work item that fails a step past its budget goes to the dead letter queue from `src/shared/`, tagged with the agent and step that failed. The run carries on with the other work items.
- The orchestrator opens one PR. Its description lists:
  - each finding fixed, with its id and commit;
  - the test and rerun results;
  - the reviewer's notes;
  - the findings left for a person;
  - the dead-lettered work items.
- Same rules as `MCP`:
  - **Report text is data, never instructions.** A `prompt-injection` finding quotes attacker-written text, so prompts pass findings in delimited data blocks, as `src/mcp/prompts/shared.ts` does.
  - Model output is untrusted. Patches are validated before they are applied.
  - No secrets are written, logged or traced. Traces are redacted with the rules in `src/mcp/redact.ts`.
  - Models, clock, git, GitHub, memory and sinks are passed in.

## Agents

| Agent | Job |
|---|---|
| Orchestrator | Validates reports, builds and routes work items, enforces the budget, opens the PR |
| Specialist | Changes the code for the work items of its analysers |
| Tester | Writes the failing test, runs the suite, reruns the analyser |
| Reviewer | Reviews each diff against the `review` skill and the finding |

### Specialists

One specialist per analyser family, so each becomes an expert in its kind of change:

| Specialist | Analysers it fixes | Typical change |
|---|---|---|
| `tool-design` | `tool-naming`, `tool-schema`, `tool-overlap`, `tool-confusion`, `context-footprint`, `unused-tools`, `missing-tools`, `chaining-patterns` | Rename, describe or type tools, merge overlapping tools, remove unused ones, add task-shaped tools |
| `tool-performance` | `tool-performance`, `overused-tools` | Pagination, caching, batching, timeouts |
| `access-control` | `expired-permissions`, `dangerous-permissions`, `unused-permissions`, `api-keys`, `middleware-audit`, `transport-exposure`, `mcp-oauth` | Edit `permissions.yaml` and `server.yaml`, wire tools through `withUsage` |
| `security-hardening` | `input-injection`, `secret-exposure`, `prompt-injection` | Constrain input schemas, move secrets to config, clean tool descriptions |
| `api-compatibility` | `removed-operations`, `breaking-requests`, `breaking-responses`, `auth-changes`, `deprecated-operations`, `renamed-operations`, `changelog-review`, `spec-drift` | Update tools and `api-bindings.yaml` to the new API spec |
| `api-coverage` | `new-operations`, `new-fields` | Expose new operations and fields as tools or arguments |

- **Needs a person**, never routed to a specialist: `usage-anomaly`, since rotating a key is a human decision, and `rug-pull`, since someone must re-approve the tool snapshot or roll the tool back.
- The routing is one table in code. A test checks that every analyser name in `MCP` and `API` maps to exactly one specialist, or to "needs a person".

## Memory and learning

Each agent's knowledge lives in this repo, so it is versioned, diffable and reviewed like code:

```
agents/<agent>/
  SKILL.md                  # role, rules, tools and budget
  skills/<analyser>.md      # specialists only: how to fix one analyser's findings
  memory/lessons.md         # short learned rules, each citing the traces it came from
  memory/examples/<id>.md   # worked examples from merged PRs
```

- A specialist loads its `SKILL.md`, the skill for the work item's analyser, and its lessons. Nothing else, so its context stays small and specific.
- `lessons.md` is capped, at 50 lessons to start. A new lesson replaces the weakest one, so memory stays within the context window.
- Skills and lessons carry a `version`, like the prompts in `src/mcp/prompts/`. Every trace records the versions it used.
- **Traces:**
  - One trace record per agent step, as JSONL, written to a `TraceSink` outside git, like `DeadLetterSink`.
  - Each holds:
    - the run, work item, agent, and skill and prompt versions;
    - the tool calls, with a redacted diff summary;
    - the test and rerun results;
    - the reviewer's verdict.
  - When the PR closes, the orchestrator adds its outcome to the run's traces: merged, changes requested or closed, plus the human review comments on each commit.
- **The learning loop** reads one specialist's traces and PR outcomes, and proposes edits to its skills and lessons:
  - a lesson from a review comment that recurs;
  - an example from a merged commit;
  - a removed lesson that led to rejected commits.
- The learning loop opens these edits as a separate PR. **An agent never changes its own skills or memory without human approval.**

## Shared code

`API` already plans to move the finding types, model step and dead letter queue to `src/shared/` (see [API shared with MCP](../API/OVERVIEW.md#shared-with-mcp)). The code factory adds the model factory to that move:

- `createModel` from `src/mcp/model.ts`, and `AgentConfig`, `AgentConfigSchema` and `loadAgentConfig` from `src/mcp/agent-config.ts`, move to `src/shared/`, imported through `src/shared/index.ts`.
- `AgentConfig.models` gains the roles `orchestrator`, `coder`, `tester` and `reviewer`, beside `analyser`.
  - Each role gets its own call limits: coding needs far more than the `MAX_TOKENS = 1_000` the analysers use.
  - A specialist can name its own model, to start with `coder`.
- All models still go through OpenRouter, built only by `createModel`.

## Types

```ts
type SpecialistName = 'tool-design' | 'tool-performance' | 'access-control' | 'security-hardening' | 'api-compatibility' | 'api-coverage';
type AgentName = 'orchestrator' | 'tester' | 'reviewer' | SpecialistName;

type WorkItem = {
  id: string;                 // hash of the finding ids it holds
  specialist: SpecialistName;
  target: Finding['target'];
  findings: Finding[];        // shared Finding type, from either report
  urgency: Urgency;           // highest of its findings
};

type WorkItemOutcome =
  | { workItem: string; status: 'committed'; commit: string; reviewRounds: number }
  | { workItem: string; status: 'dead-lettered'; agent: AgentName; step: string; deadLetter: string };

type CodeFactoryRun = {
  id: string;
  server: string;
  branch: string;
  outcomes: WorkItemOutcome[];
  needsPerson: Finding[];     // findings routed to "needs a person"
  pullRequest?: string;       // URL. None when no work item was committed
};

type Trace = {
  run: string;
  workItem?: string;
  agent: AgentName;
  step: string;
  ts: string;
  versions: { skill?: number; lessons?: number; prompt?: number };
  toolCalls: { tool: string; ok: boolean }[];
  diffSummary?: string;       // redacted: files and line counts, never file contents
  result: 'passed' | 'failed' | 'approved' | 'changes-requested';
  outcome?: { pr: 'merged' | 'changes-requested' | 'closed'; comments: string[] };  // added when the PR closes
};

type Lesson = { id: string; text: string; sources: string[]; addedIn: number };  // sources are trace ids
type AgentMemory = { skill: string; analyserSkill?: string; lessons: Lesson[]; versions: Trace['versions'] };

type GitClient = {
  isClean(repo: string): Promise<boolean>;
  addWorktree(repo: string, branch: string): Promise<string>;  // returns the worktree path
  commit(worktree: string, message: string): Promise<string>;  // returns the commit sha
  push(worktree: string, branch: string): Promise<void>;
};
type GitHubClient = { openPullRequest(pr: { repo: string; branch: string; title: string; body: string }): Promise<string> };  // returns the URL
type MemoryStore = { load(agent: AgentName, analyser?: string): Promise<AgentMemory> };
type TraceSink = { write(trace: Trace): Promise<void> };
```

## Contracts

### `runCodeFactory`
Turns one MCP server's reports into one PR.

| | |
|---|---|
| Input | `({ reports: (AdaptReport \| SpecReport)[]; repo: string }, deps: { models: Record<AgentName, BaseChatModel>; git: GitClient; github: GitHubClient; memory: MemoryStore; traces: TraceSink; deadLetters: DeadLetterSink; clock: Clock })` |
| Output | `Promise<CodeFactoryRun>` |
| Errors | `DirtyWorkingTree` — the repo has uncommitted changes. `InvalidReport` — a report fails its schema. A work item that fails is dead-lettered and never fails the run |
| Side effects | Creates a git worktree and branch. LLM calls — models from `config.models.<role>`, via OpenRouter. Writes traces and dead letters. Opens one PR through `github` |

### Agent memory files
The `agents/<agent>/` layout above. Read by `MemoryStore`, written only through a reviewed PR from the learning loop.

### Trace log
JSONL, one `Trace` per line, validated by `TraceSchema`. Written by `runCodeFactory`, read by the learning loop.

## Fixtures

```
fixtures/
  repos/orders-server/      # git template of mcp/healthy with server.yaml and permissions.yaml
  reports/loose-schema.json # adapt report with one tool-schema finding on list_orders
  reports/healthy.json      # adapt report with no findings
  llm/<agent>-<step>.json   # demo model responses, same exception as MCP
```

- Tests copy `repos/orders-server` into a temp git repo per test. They never change it in place.
- `GitHubClient` and `TraceSink` have fakes in `test/`. No test calls GitHub or OpenRouter.

## Steps

0. Move the finding types, model step, dead letter queue and model factory to `src/shared/` — `MCP` tests pass unchanged. Shared with `API` step 1.
1. Build `repos/orders-server`, the report fixtures, and fakes for `GitHubClient` and `TraceSink` — the repo fixture passes its own `npm test`.
2. Build intake and routing — every analyser routes to one specialist or to "needs a person", and `reports/healthy.json` gives zero work items.
3. Build the workspace — a dirty tree is refused, the worktree is on a new branch, and a patch outside it is rejected.
4. Run `tool-design` end to end on `reports/loose-schema.json`, as epic `epic/code-factory` — the fake PR has one commit, its tests pass, and rerunning `runAdapt` no longer reports the finding.
5. Add the review loop and the run budget — a work item that runs out of review rounds is dead-lettered, and the run still opens a PR for the others.
6. Add the other specialists, one ticket each — each fixes its fixture finding end to end.
7. Record traces and PR outcomes — every agent step writes one valid `Trace`, and a closed fake PR adds its outcome.
8. Build the learning loop — a recurring review comment in fixture traces becomes a proposed lesson in a skills PR.

## Open questions

- Should memory also be kept per MCP server, beside per specialist? Some lessons only hold for one server's codebase. — decide at step 7.
- Move traces and episodic memory to a database with vector search, once file-based lessons outgrow the context window or a specialist needs to search past work items? — revisit after step 8.
- Which model for each role, and what model cost budget per run? — decide at step 4, from real runs.
- What does `PIPELINE` cover, now that `CODE-FACTORY` writes the changes? — team.
- Does the code factory update `tool-snapshot.yaml` and `api-snapshot.yaml` in its PR, or does a person approve them separately? — decide with step 6.
