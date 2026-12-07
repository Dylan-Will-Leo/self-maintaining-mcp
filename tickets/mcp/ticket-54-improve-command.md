# The `improve` command: open the improvement loop's PR

Branch: `feature/improvement-loop--improve-command`, from `epic/improvement-loop`. Step 4 of the [improvement loop plan](../../plans/MCP/IMPROVEMENT-LOOP.md). Depends on [`runImprovementLoop`](ticket-53-run-improvement-loop.md).

## What is the problem we are trying to solve?

`runImprovementLoop` returns proposals in memory. Nothing writes them to the server folders or puts them in front of a person.

## Who is impacted?

Whoever runs the adapt agent and reviews override changes.

## What is the proposed solution?

A PIPELINE `improve` command runs the loop over one or more server folders, writes each changed `adapt.yaml` on a new branch and opens one draft PR. The PR description lists every proposal with the verdicts behind it and the findings it removes, then "Rules to review" and "Prompts to review".

## Technical approach

- `src/pipeline/commands/improve.ts`, flags as in the plan. Builds each `ImprovementServer` from its folder: `reports/*-adapt.json` (not `-replayed`), `feedback.jsonl`, `dead-letters.jsonl`, and `loadAdaptContext` for `context`.
- Git and GitHub through the code factory's `createGitClient` and the GitHub client factory, as `learn` uses them. Refuses a dirty working tree. Branch `improvement-loop/<date>`.
- No proposals: no branch, no PR, exit `0`. The JSON summary always lists the counts.

## Definition of done

- [ ] Tests written first (TDD) with a fake GitHub client: proposals give one branch, one commit per changed `adapt.yaml` and one draft PR whose body lists them
- [ ] No proposals open nothing; a dirty tree exits `1` and changes nothing
- [ ] Typecheck, lint and the relevant tests pass
- [ ] PIPELINE CLI table and `.claude/MAP.md` updated
