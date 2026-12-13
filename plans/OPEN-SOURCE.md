# Open source

What has to be true before the repo goes public: the open source phase's tickets, two tickets from other phases, and a checklist of decisions and repo settings. The repo goes public once all three are done.

## Open source phase

Its own tickets, in [`tickets/open-source/`](../tickets/open-source/), worked in order on `epic/open-source`. The epic holds these tickets only; no other phase's tickets land on it.

| Ticket | Why it blocks |
|---|---|
| [01 Run checks without secrets](../tickets/open-source/ticket-01-checks-without-secrets.md) | Model-written checks can read `OPENROUTER_API_KEY` and `GITHUB_TOKEN` today |
| [02 The tester sees the new spec](../tickets/archive/open-source/ticket-02-tester-sees-the-new-spec.md) | The main use case, an API change fixed by the code factory, never commits |
| [03 CI checks for a public repo](../tickets/archive/open-source/ticket-03-public-repo-ci.md) | Secret scan and dependency licence check, before outside contributors arrive |
| [04 An installable package](../tickets/open-source/ticket-04-installable-package.md) | The CLI only runs from a clone |
| [06 A README for newcomers](../tickets/archive/open-source/ticket-06-readme-for-newcomers.md), before 05 | A visitor can't easily find how to install, try, use or fork it |
| [05 Rehearse the demo through OpenRouter](../tickets/open-source/ticket-05-openrouter-rehearsal.md) | The default provider has never run the demo. Needs a key |

## From other phases

Done in their own epics, but merged into `main` before going public:

| Ticket | Epic | Why |
|---|---|---|
| [Code factory phase 3 acceptance](../tickets/code-factory/ticket-24-phase-3-acceptance.md) | `epic/code-factory-phase-3` | Checks a full run through the process tool lister, which is how a user's real server is listed |
| [Report each adapt run's model cost](../tickets/mcp/ticket-45-cost-reporting.md) | `epic/adapt-phase-5` | Users pay for their own models; `factory` reports cost, `adapt` doesn't |

Not needed first: the other API phase 2, code factory phase 3 and adapt phase 5 tickets, and pipeline phase 1.

## Checklist

Decisions and repo settings, not code:

- [ ] Licence agreed by all four contributors, and `LICENSE` added
- [ ] Each contributor agrees to their commit email being public, or history is rewritten first
- [ ] Anthropic's terms checked for documenting `ADAPT_MODEL_PROVIDER=claude-code` publicly; if not allowed, the docs drop it
- [ ] `SECURITY.md`: the code factory runs model-written code, what the safeguards are, what they don't stop, and how to report a vulnerability
- [ ] `CONTRIBUTING.md`, from the workflow in `.claude/CLAUDE.md`, with issue and PR templates
- [x] README quick start for a stranger, and a status line: phase 0, Windows slower ([#154](https://github.com/Dylan-Will-Leo/self-maintaining-mcp/issues/154))
- [ ] Every link in `README.md`, `plans/` and `.claude/` works from GitHub
- [ ] Branch protection on `main`: PR required, `ci` must pass
- [ ] Repo description and topics set
- [ ] The open source phase merged into `main`
- [ ] Both tickets from other phases merged into `main`
- [ ] Repo made public
