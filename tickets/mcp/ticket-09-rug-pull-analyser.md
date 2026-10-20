# `rug-pull` analyser

Branch: `feature/adapt-phase-1--rug-pull-analyser`, from `epic/adapt-phase-1`. Phase 1, ticket 9 of 10. Depends on [run adapt](../archive/mcp/ticket-02-run-adapt.md).

## What is the problem we are trying to solve?

A tool definition can change after users approved it, and clients never re-ask. A changed description or schema can quietly turn a safe tool into an exfiltration path. That's a rug pull. Nothing compares live tools against the approved tool snapshot.

## Who is impacted?

Agents and users trusting an approved server, and the maintainer, whose server may have been tampered with.

## What is the proposed solution?

Compare `tools/list` with `tool-snapshot.yaml`. Flag every changed tool as critical and every unapproved new tool as high.

## Technical approach

- `src/mcp/analysers/rug-pull.ts` exports `createRugPullAnalyser()`. Category `security`.
- `appliesTo`: `ctx.toolSnapshot` is set.
- Tools are matched by `name`. Each field (`title`, `description`, `inputSchema`, `outputSchema`, `annotations`) is compared with `canonicalJson` from `src/mcp/canonical-json.ts`, so key order doesn't matter.

  | Case | Urgency | Evidence |
  |---|---|---|
  | A tool exists in both, and a field differs | `critical` | `tools`, ref `<tool>.<field>`, one line per changed field. Descriptions show the first 80 characters before → after |
  | A tool is live but not in the snapshot | `high` | `tools`, ref `<tool>`, detail `not in snapshot approved <approvedAt>` |
  | A tool is in the snapshot but not live | none | A removed tool can't be abused |

- `target` is `{ kind: 'tool', name }`. `confidence` is `1`. The suggestion: review the change and re-approve the snapshot, or roll the tool back.
- Evidence text comes from tool descriptions, which can hold injected instructions. It's quoted as data and never interpreted. `renderReport` escapes it.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] `mcp/rug-pull` + `config/healthy` gives exactly one `critical` finding, for `create_refund`, with one evidence line per changed field
- [ ] `mcp/healthy` + `config/healthy` gives no findings
- [ ] A live tool missing from the snapshot gives one `high` finding (inline snapshot)
- [ ] A context without `toolSnapshot` makes the analyser not apply
- [ ] Typecheck, lint and tests pass
