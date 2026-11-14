# Plan the improvement loop

Branch: `feature/adapt-phase-5--improvement-loop-plan`, from `epic/adapt-phase-5`. Phase 5, ticket 48. Docs only. Its build tickets follow from it.

## What is the problem we are trying to solve?

Thresholds and prompts in `config/adapt.yaml` are measured on fixtures, not on real servers. A server whose usage is normal for it, such as one tool taking 80% of calls by design, gets the same finding every run. The plan calls for an improvement loop that tunes them per server, but its owner, input and output are undecided, so it can't be ticketed.

## Who is impacted?

Maintainers who get repeated findings they've already judged, and whoever runs the adapt agent.

## What is the proposed solution?

Write `plans/MCP/IMPROVEMENT-LOOP.md` with the decisions below as the starting proposal, then the build tickets.

- **Owner:** `MCP` owns the logic, `runImprovementLoop` in `src/mcp/`. PIPELINE schedules it, as it does `learn`.
- **Input:** maintainer feedback on findings, plus dead letters.
  - Feedback: a `feedback.jsonl` in the server folder, one `{ findingId, verdict: 'fixed' | 'wont-fix' | 'false-positive', note? }` per line. The code factory adds `fixed` for committed work items; people add the rest.
  - Dead letters: repeated `model` dead letters on one analyser point at its prompt.
- **Output:** proposed overrides to the server's `adapt.yaml`, opened as a PR on the repo that holds the server folders. Never applied automatically.
- **Guardrails:** proposals obey the override rules: an optimisation analyser may change freely; a security analyser may only get stricter, so false positives on security analysers become a ticket, never an override. Each proposal cites the findings and feedback behind it and shows the findings it would have removed from the last 4 reports.
- **Prompts:** prompt changes are not per server. Repeated dead letters or false positives across servers become a ticket against `src/mcp/prompts/`, not an override.

## Technical approach

- Follow the plan template in the `docs` skill. Include `## Contracts` for `runImprovementLoop` and the feedback file, and `## Steps` with one ticket per step.
- Add **Finding feedback** to the glossary.
- Link the new plan from the MCP phase 5 list and `.claude/MAP.md`.

## Definition of done

- [ ] `plans/MCP/IMPROVEMENT-LOOP.md` written and reviewed by a person
- [ ] Build tickets written under `tickets/mcp/` and linked from its `## Steps`
- [ ] MCP phase 5 list and glossary updated
