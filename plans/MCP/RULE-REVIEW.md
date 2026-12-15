# Rule review

Keeps the security analysers' rules current with the sources they come from. It reads an allow-listed set of sources, drafts stricter rules as findings for the code factory, and changes nothing itself: a person merges every PR.

## Goal

- A new MCP spec version, advisory or missed attack names the analysers to revisit within one scheduled run.
- Every proposal reaches a PR with a fixture of the attack and a test that flags it while `healthy` stays clean.
- No proposal makes a security analyser looser.

## Scope

- In: the allow-listed sources, the `rule-sources` collector, the `runRuleReview` model step, the rule review report, the code factory route for it, the PIPELINE `rules` command.
- In, done: rule provenance ([ticket 47](../../tickets/archive/mcp/ticket-47-rule-provenance.md)) and the MCP spec watch ([ticket 50](../../tickets/archive/mcp/ticket-50-mcp-spec-watch.md)).
- Out: optimisation analysers — the [improvement loop](IMPROVEMENT-LOOP.md) tunes those per server.
- Out: sources outside the allow-list, such as search results or blog posts — unbounded and unvetted.
- Out: looser rules, even when a source suggests one — a person decides that by hand.

## Design

- **`MCP` owns it. Changes go to `CODE-FACTORY`** as findings in a rule review report, which the code factory takes like an adapt report. It writes the change with a fixture and a test, and opens a PR a person merges. No new path writes to this repo.
- **Sources, allow-listed in code** (`RULE_SOURCES`), each with a fixed URL or file:

  | Source | Where | What review looks for |
  |---|---|---|
  | MCP spec versions | `checkMcpSpecVersions` | A version newer than the provenance cites |
  | MCP spec changelog | The changelog page of each version newer than the provenance cites | Changed MUST and SHOULD rules in authorization, transports and security best practices |
  | RFC 9700 | The RFC text, fetched once and pinned by hash | Guidance `mcp-oauth` doesn't check |
  | OWASP LLM Top 10 | The project's published list | A new or renumbered entry the provenance cites |
  | GitHub security advisories | The public advisory API, filtered to `@modelcontextprotocol/sdk` | An attack class no analyser flags |
  | Missed attacks | `rule-review/missed.jsonl` in this repo, written by people | An attack a real server suffered that no analyser flagged |

- **Fetching is a new collector, `collectRuleSources`, not the `API` area's `spec-source`.** `spec-source` is bound to `ApiSourceConfig`, spec observations and `loadSpec`. Only its pattern carries over: an injected `fetch`, a timeout, no credentials, and `If-None-Match` with the last ETag, kept in `rule-review/sources.json`. Only changed documents go on to review.
- **Fetched content is untrusted.** It reaches the model inside `<data>` blocks, with the same data rules as the analyser prompts.
- **The model step drafts, code checks.** `runRuleReview` gives the model one changed document, every security analyser's section with its provenance, and the analyser descriptions. It returns proposals validated with zod. Code then drops any proposal:
  - whose `quote` doesn't appear verbatim in the document;
  - that changes a value the wrong way by the strictness table in `src/mcp/adapt-settings.ts`, or a key the table doesn't list;
  - with a new pattern that doesn't compile.

  A dropped proposal is listed with the reason, never retried.
- **Output:**
  - Stricter values and new patterns for `config/adapt.yaml` become findings with `category: 'security-hardening'`, routed to the `security-hardening` specialist. Its work item must add an attack fixture and a test. The tester checks that the attack is flagged and `healthy` stays at zero findings.
  - New rules and new analysers become ticket drafts in the report, for a person: they need design, not a value change.
  - Every merged change updates the section's `provenance`: the new basis and `reviewed` set to the merge date.
- **Model:** the `analyser` role and `config/adapt.yaml` `model` limits. A run with no changed document makes no model call.

## Contracts

### `collectRuleSources`
Fetches the allow-listed sources and returns the documents that changed since the last run.

| | |
|---|---|
| Input | `(state: RuleSourceState, deps: { fetch; clock; timeoutMs; readFile })` |
| Output | `Promise<{ documents: RuleSourceDocument[]; state: RuleSourceState; failed: { source: RuleSourceName; reason: string }[] }>` |
| Errors | None thrown. A source that fails lands in `failed` and the others still run |
| Side effects | One unauthenticated GET per web source, with `If-None-Match`. Reads `rule-review/missed.jsonl` |

### `runRuleReview`
Drafts rule proposals from changed source documents.

| | |
|---|---|
| Input | `(documents: RuleSourceDocument[], deps: { settings: AdaptSettings; model: BaseChatModel; price?: ModelPrice; clock: Clock })` |
| Output | `Promise<RuleReviewReport>` |
| Errors | None thrown. A model step that fails after one repair call becomes a dead letter in the report |
| Side effects | One LLM call per document, plus at most one repair call — model from `config.models.analyser`, via OpenRouter |

```ts
type RuleSourceName = 'mcp-spec-versions' | 'mcp-spec-changelog' | 'rfc-9700' | 'owasp-llm-top-10' | 'sdk-advisories' | 'missed-attacks';

type RuleSourceDocument = { source: RuleSourceName; ref: string; text: string };  // ref: URL and ETag, or hash

type RuleProposal =
  | { kind: 'stricter-value'; analyser: AnalyserName; key: string; from: unknown; to: unknown; source: RuleSourceName; quote: string; reason: string }
  | { kind: 'new-pattern'; analyser: 'prompt-injection' | 'input-injection'; pattern: { label: string; pattern: string; flags?: string }; source: RuleSourceName; quote: string; reason: string }
  | { kind: 'new-rule'; analyser?: AnalyserName; title: string; source: RuleSourceName; quote: string; reason: string };

type RuleReviewReport = {
  generatedAt: string;
  sources: { source: RuleSourceName; ref: string }[];  // every document reviewed
  findings: Finding[];                                  // stricter-value and new-pattern proposals, for the code factory
  tickets: { title: string; analyser?: AnalyserName; source: RuleSourceName; quote: string; reason: string }[];  // new-rule proposals
  dropped: { proposal: RuleProposal; reason: string }[];
  deadLetters: ReportDeadLetter[];
  cost: AdaptCost;
};
```

### `rules` command
`self-maintaining-mcp rules [--settings <file>]` runs `checkMcpSpecVersions`, `collectRuleSources` and `runRuleReview` on this repo, and writes `rule-review/reports/<date>-rules.{json,md}`. `factory --report` takes the JSON. Exits `1` when a source or model step failed.

## Steps

1. `collectRuleSources`: `RULE_SOURCES`, ETag state, recorded fixture pages for each web source — [ticket](../../tickets/mcp/ticket-55-rule-sources-collector.md).
2. `runRuleReview`: prompt, `RuleProposalSchema`, the quote, strictness and pattern checks, `RuleReviewReport` — [ticket](../../tickets/mcp/ticket-56-run-rule-review.md).
3. The code factory takes a rule review report: intake, routing to `security-hardening`, the attack fixture and `healthy` checks — [ticket](../../tickets/mcp/ticket-57-code-factory-rule-review-report.md).
4. The PIPELINE `rules` command — [ticket](../../tickets/mcp/ticket-58-rules-command.md).

## Open questions

- How often should `rules` run? Weekly is the starting proposal. Decide once step 4 runs on a schedule and its cost is known.
- Should missed attacks come from somewhere other than a file people edit, such as issues with a label? Decide when the first one is reported.
