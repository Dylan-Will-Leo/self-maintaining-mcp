# Improvement loop

Tunes each server's adapt settings from what its maintainers said about past findings, so a finding they have judged stops coming back. It only proposes: every change is a PR a person merges.

## Goal

- A finding marked `wont-fix` or `false-positive` stops reappearing on that server once one improvement PR is merged.
- No security analyser gets looser through the loop.
- Every proposal shows the findings it would have removed from the server's last 4 adapt reports, and removes no finding nobody judged.

## Scope

- In: finding feedback, `runImprovementLoop` in `src/mcp/`, override proposals for optimisation analysers, the PIPELINE `feedback` and `improve` commands.
- Out: applying an override without a PR — overrides belong to whoever runs the adapt agent.
- Out: per-server prompt changes — prompts are shared, so a prompt problem becomes a ticket against `src/mcp/prompts/`.
- Out: new or stricter security rules — rule review does that ([ticket 49](../../tickets/mcp/ticket-49-rule-review-plan.md)).
- Out: the code factory's agent memory — the [learning loop](../CODE-FACTORY/OVERVIEW.md) does that.

## Design

- **`MCP` owns the logic, PIPELINE runs it.** `runImprovementLoop` is pure: reports, feedback and dead letters in, proposals out. The PIPELINE `improve` command reads the server folders, writes the proposed `adapt.yaml` overrides on a new branch and opens one PR, as `learn` does.
- **Input:**
  - Finding feedback: `feedback.jsonl` in the server folder, one verdict per line. A finding id hashes the analyser, method and target, so a verdict holds for that finding in every later report.
  - `fixed` verdicts come from `pr-outcome`, for each finding a merged code factory run fixed. People add `wont-fix` and `false-positive` with the `feedback` command.
  - The last `reports` adapt reports and the dead letters in their windows.
- **Proposals, optimisation analysers only.** An analyser qualifies when at least `minVerdicts` of its findings have a `wont-fix` or `false-positive` verdict and still appear in the latest report.
  - Rule findings: the loop searches the analyser's tuning key for the smallest change that removes every judged finding. `TUNING` in code names the key, the direction that loosens it and a bound, for example `overused-tools` `share`, higher, up to 0.95. Each candidate value reruns the analyser's rules over each report's window with `runAnalyserStep`, with no model call. A candidate that also removes an unjudged finding is rejected.
  - Model findings, and rule findings no candidate removes cleanly: the loop proposes adding their ids to the section's `ignore` list. The report lists ignored findings under `## Ignored`, so they stay visible.
- **Security analysers are never tuned.** A `false-positive` verdict on a security finding goes in the PR description under "Rules to review", for a person to ticket. Every proposed override passes `parseAdaptSettings(defaults, override)` before it is written, so the strictness table also blocks it.
- **Prompts.** An analyser with at least `deadLetterThreshold` `model` dead letters across the servers in one run goes under "Prompts to review" in the PR description.
- **No model in the first version.** Every proposal comes from reruns and counts, so the loop has no model output to validate.
- The settings live in a new `improvement-loop` section of `config/adapt.yaml`, defaults only: `reports: 4`, `minVerdicts: 2`, `deadLetterThreshold: 3`.

## Contracts

### `runImprovementLoop`
Proposes override changes for each server from its finding feedback, reports and dead letters.

| | |
|---|---|
| Input | `(servers: ImprovementServer[], deps: { defaults: string; settings: AdaptSettings; analysers: (settings: AdaptSettings) => Analyser[]; clock: Clock })` |
| Output | `Promise<ImprovementResult>` |
| Errors | `InvalidAdaptInput` — a server's override doesn't parse. A server without feedback gives no proposals |
| Side effects | None. Reruns rules in memory and calls no model |

```ts
type ImprovementServer = {
  name: string;
  override?: string;                  // the server folder's adapt.yaml
  reports: AdaptReport[];             // newest first, at most improvement-loop.reports
  feedback: FindingFeedback[];
  deadLetters: DeadLetter[];
  context: (window: { from: string; to: string }) => Promise<AdaptContext>;  // as replay builds it
};

type ImprovementProposal =
  | { server: string; analyser: AnalyserName; kind: 'tune'; key: string; from: unknown; to: unknown; verdicts: string[]; removes: string[] }
  | { server: string; analyser: AnalyserName; kind: 'ignore'; findingIds: string[]; verdicts: string[] };

type ImprovementResult = {
  proposals: ImprovementProposal[];
  overrides: Record<string, string>;  // server name to its new adapt.yaml text, each parsed by parseAdaptSettings
  rulesToReview: { server: string; analyser: AnalyserName; findingIds: string[] }[];
  promptsToReview: { analyser: AnalyserName; deadLetters: number }[];
};
```

### Finding feedback file
`feedback.jsonl` in the server folder, parsed with `FindingFeedbackSchema`. Append-only. The newest verdict on a finding wins.

```ts
type FindingFeedback = {
  findingId: string;                  // 16 hex characters, as Finding.id
  verdict: 'fixed' | 'wont-fix' | 'false-positive';
  by: string;                         // a person, or pr-outcome
  at: string;                         // ISO timestamp
  note?: string;                      // at most 500 characters
};
```

### `feedback` command
`self-maintaining-mcp feedback --server <dir> --finding <id> --verdict <wont-fix|false-positive> --by <name> [--note <text>]` appends one verdict. An id in no report of the server exits `1`. `fixed` is left to `pr-outcome`.

### `improve` command
`self-maintaining-mcp improve --repo <server folders repo> --github-repo <owner/name> --server <dir>... [--settings <file>]` runs `runImprovementLoop`, writes each changed `adapt.yaml` on an `improvement-loop/<date>` branch and opens a draft PR. It refuses a dirty working tree. With no proposals it opens nothing and exits `0`.

## Steps

1. Finding feedback: `FindingFeedbackSchema`, the `feedback` command, and `pr-outcome` writing `fixed` — [ticket](../../tickets/mcp/ticket-51-finding-feedback.md).
2. An `ignore` list in each optimisation analyser section, and `## Ignored` in the report — [ticket](../../tickets/mcp/ticket-52-ignored-findings.md).
3. `runImprovementLoop`: `TUNING`, rules-only reruns, `ignore` proposals, rules and prompts to review — [ticket](../../tickets/mcp/ticket-53-run-improvement-loop.md).
4. The PIPELINE `improve` command and its PR — [ticket](../../tickets/mcp/ticket-54-improve-command.md).

## Open questions

- Should `fixed` verdicts feed a precision figure per analyser in the report? They aren't used for tuning. Decide after step 3, from real feedback.
- Should a model draft the PR's explanation of each proposal? Only once the deterministic version has run on real servers.
