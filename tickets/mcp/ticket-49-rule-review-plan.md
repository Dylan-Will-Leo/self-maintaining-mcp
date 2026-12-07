# Plan rule review

Branch: `feature/adapt-phase-5--rule-review-plan`, from `epic/adapt-phase-5`. Phase 5, ticket 49. Docs only. Depends on [rule provenance](../archive/mcp/ticket-47-rule-provenance.md). Its build tickets follow from it.

## What is the problem we are trying to solve?

The security analysers' rules age: new MCP spec versions, new OAuth guidance, new attacks found in real servers. The MCP plan sketches a rule review agent that proposes stricter rules, but leaves it as a list of decisions, so it can't be built.

## Who is impacted?

Every hosted server's users, who rely on the security analysers catching current attacks.

## What is the proposed solution?

Write `plans/MCP/RULE-REVIEW.md` from the phase 5 sketch, deciding each point:

- **Owner:** `MCP`. Code changes go to `CODE-FACTORY` as work items on this repo.
- **Sources, allow-listed:** MCP spec versions and changelog, RFC 9700, the OWASP LLM Top 10, GitHub security advisories for `@modelcontextprotocol/sdk`, and attacks found in real servers that no analyser flagged.
- **Fetching:** a collector at the edge, like the `API` area's `spec-source`, tested against recorded fixture pages. Decide whether `spec-source` is reused or a new `rule-sources` collector shares its fetch code.
- **Output:** proposals only. Stricter patterns or thresholds in `config/adapt.yaml` open as a PR; new rules or analysers become tickets. A human merges every PR.
- **Guardrails:** fetched content is untrusted; model output validated with zod; a proposal may only make a security analyser stricter, by the strictness table in `src/mcp/adapt-settings.ts`; each proposal brings a fixture of the attack and a test that it's flagged while `healthy` stays clean.
- **Order:** provenance ([ticket 47](../archive/mcp/ticket-47-rule-provenance.md)), then the deterministic MCP spec watch ([ticket 50](../archive/mcp/ticket-50-mcp-spec-watch.md)), then the model step that drafts proposals.

## Technical approach

- Follow the plan template in the `docs` skill, with `## Contracts` for the collector, the proposal type and `runRuleReview`.
- Replace the sketch in the MCP phase 5 list with a link to the new plan.

## Definition of done

- [ ] `plans/MCP/RULE-REVIEW.md` written and reviewed by a person
- [x] Build tickets for the model step written and linked from its `## Steps`
- [x] MCP phase 5 list updated
