# Open source

The release checklist. The repo is public under [Apache 2.0](../LICENSE). The open source phase is done and merged into `main`, released as `v0.1.0` and announced. Nothing is left on this checklist.

## Open source phase

Done on `epic/open-source`, merged into `main` in #198. Each ticket is in [`tickets/archive/open-source/`](../tickets/archive/open-source/):

| Ticket | What it fixed |
|---|---|
| [01 Run checks without secrets](../tickets/archive/open-source/ticket-01-checks-without-secrets.md) | Model-written checks could read `OPENROUTER_API_KEY` and `GITHUB_TOKEN` |
| [02 The tester sees the new spec](../tickets/archive/open-source/ticket-02-tester-sees-the-new-spec.md) | An API change fixed by the code factory never committed |
| [03 CI checks for a public repo](../tickets/archive/open-source/ticket-03-public-repo-ci.md) | No secret scan or dependency licence check |
| [04 An installable package](../tickets/archive/open-source/ticket-04-installable-package.md) | The CLI only ran from a clone |
| [06 A README for newcomers](../tickets/archive/open-source/ticket-06-readme-for-newcomers.md) | A visitor couldn't easily find how to install, try, use or fork it |
| [07 Contributing guide, templates and working links](../tickets/archive/open-source/ticket-07-contributing-and-links.md) | No guide or templates, and 29 broken links on GitHub |
| [08 Apache 2.0 licence](../tickets/archive/open-source/ticket-08-apache-licence.md) | No licence |

Ticket 05, the OpenRouter rehearsal, didn't block the release. It is now [pipeline ticket 23](../tickets/pipeline/ticket-23-openrouter-rehearsal.md). Until it's done, [`DEMO.md`](PIPELINE/DEMO.md) says the OpenRouter path hasn't been rehearsed.

Two tickets from other phases also had to reach `main` first, and both did: [code factory phase 3 acceptance](../tickets/archive/code-factory/ticket-24-phase-3-acceptance.md) and [adapt run cost](../tickets/archive/mcp/ticket-45-cost-reporting.md).

## Checklist

- [x] `LICENSE`, Apache 2.0, agreed by all four contributors
- [x] Each contributor agrees to their commit email being public
- [x] Anthropic's terms checked for `ADAPT_MODEL_PROVIDER=claude-code`: the README, `DEMO.md` and the issue templates don't document it. The code and plans keep it
- [x] `SECURITY.md`, `CONTRIBUTING.md`, and issue and PR templates
- [x] README quick start and status line: phase 0, Windows slower ([#154](https://github.com/Dylan-Will-Leo/self-maintaining-mcp/issues/154))
- [x] Every link in `README.md`, `plans/` and `.claude/` works on GitHub
- [x] The open source phase and both other phases' tickets merged into `main`
- [x] Repo made public
- [x] Dependabot alerts resolved (#207)
- [x] Rulesets: `main` needs a PR with one approval, `ci` passing and 90% coverage; `v*` tags only from org admins
- [x] Repo description and topics set
- [x] Release tagged [`v0.1.0`](https://github.com/Dylan-Will-Leo/self-maintaining-mcp/releases/tag/v0.1.0)
- [x] Repo announced on X
