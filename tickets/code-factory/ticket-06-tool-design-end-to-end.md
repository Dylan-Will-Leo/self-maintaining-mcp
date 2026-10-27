# `tool-design` end to end

Branch: `feature/code-factory--tool-design-end-to-end`, from `epic/code-factory`. Ticket 6 of 17. Depends on tickets [3](../archive/code-factory/ticket-03-intake-and-routing.md), [4](../archive/code-factory/ticket-04-workspace.md) and [5](../archive/code-factory/ticket-05-memory-store.md).

## What is the problem we are trying to solve?

Nothing yet turns a finding into a change. The first end-to-end run proves the whole shape on one real finding: `list_orders.status` has no type in `mcp/loose-schema`.

## Who is impacted?

MCP server maintainers, who get a tested PR instead of a report to act on.

## What is the proposed solution?

`runCodeFactory` takes the `loose-schema` report and opens one PR that types `list_orders.status`, with a test, an updated tool snapshot and a description of what changed.

## Technical approach

- Add `@langchain/langgraph`, pinned. Check its licence.
- `src/code-factory/work-item-graph.ts`: one LangGraph.js graph per work item, with a checkpointer:
  1. `tester.write`: writes a failing test for the finding, through `apply_patch`, then runs `npm test` to see it fail.
  2. `specialist.change`: changes the code with the tools until `npm test` passes.
  3. `tester.verify`: runs `npm test`, `npm run lint` and `npm run typecheck`, then reruns the analyser that raised the finding with `runAdapt`:
     - It builds the tool list by importing the worktree's `createServer`, through an injected `ToolLister`.
     - The finding must be gone, and no new finding may appear on the same target.
     - **A finding whose evidence is only `logs` is exempt.** The rerun uses the old usage log, so it can't show the fix. The PR marks the finding "to be confirmed by the next adapt run".
  4. `reviewer.review`: one pass, returning `{ verdict: 'approve' | 'changes-requested', comments }`, validated with zod. Changes requested dead-letters the work item here. The loop comes in [ticket 7](ticket-07-review-loop-and-budget.md).
- Every structured model output is validated with zod. Prompts pass findings and file contents as `<data>` blocks with the shared data rules.
- `src/code-factory/run-code-factory.ts`, from the plan's contract:
  1. intake;
  2. `openWorkspace`, which throws `DirtyWorkingTree` on a dirty repo;
  3. one graph per work item, one at a time in the run's worktree, then one commit per approved work item, with the finding ids in the message;
  4. regenerate `tool-snapshot.yaml` from the new tool list, with `approvedAt` from the clock;
  5. push, then `github.openPullRequest` with the body from `renderPullRequest(run)`.
- `deps.models` covers the tester, reviewer and specialists only. Remove the unused `orchestrator` role from `AgentConfig`, `OPTIONAL_ROLES` and `MODEL_LIMITS` in `src/shared/`, and from their tests.
- The PR body lists:
  - each finding fixed, with its id and commit;
  - test and rerun results;
  - the reviewer's comments;
  - findings left for a person;
  - dead-lettered work items;
  - the report's own dead letters.
- Tests use `createFakeModel` with fixtures `llm/tester-write.json`, `llm/tool-design-change.json` and `llm/reviewer-review.json`.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `reports/loose-schema.json` on a `mcp/loose-schema` repo opens one fake PR with one commit, and the worktree passes `npm test`, lint and typecheck
- [ ] Rerunning `runAdapt` on the changed server reports no `tool-schema` finding on `list_orders`
- [ ] The commit updates `tool-snapshot.yaml` to the new tool list
- [ ] The PR body lists the `tool-schema` finding as fixed and `rug-pull` as left for a person
- [ ] `reports/healthy.json` opens no PR and leaves no branch
- [ ] A `changes-requested` verdict dead-letters the work item, and no PR opens when nothing was committed
- [ ] `AgentConfig` has no `orchestrator` role, and `ADAPT_MODEL_ORCHESTRATOR` is no longer read
- [ ] Typecheck, lint and tests pass
- [ ] The design and contract in `plans/CODE-FACTORY/OVERVIEW.md` match what was built, including the logs-only exemption

## Out of scope

- Starting a real stdio or HTTP server to list its tools: the fixture `ToolLister` imports `createServer`. A real lister is its own ticket when the first real repo is onboarded.
