# Open source

What has to be true before the repo is announced: the open source phase's tickets, two tickets from other phases, and a checklist of decisions and repo settings. The repo is public, unannounced, so CI runs free; it's announced once all three are done.

## Open source phase

Its own tickets, in [`tickets/open-source/`](../tickets/open-source/), worked in order on `epic/open-source`. The epic holds these tickets only; no other phase's tickets land on it.

| Ticket | Why it blocks |
|---|---|
| [01 Run checks without secrets](../tickets/archive/open-source/ticket-01-checks-without-secrets.md) | Model-written checks can read `OPENROUTER_API_KEY` and `GITHUB_TOKEN` today |
| [02 The tester sees the new spec](../tickets/archive/open-source/ticket-02-tester-sees-the-new-spec.md) | The main use case, an API change fixed by the code factory, never commits |
| [03 CI checks for a public repo](../tickets/archive/open-source/ticket-03-public-repo-ci.md) | Secret scan and dependency licence check, before outside contributors arrive |
| [04 An installable package](../tickets/archive/open-source/ticket-04-installable-package.md) | The CLI only runs from a clone |
| [06 A README for newcomers](../tickets/archive/open-source/ticket-06-readme-for-newcomers.md) | A visitor can't easily find how to install, try, use or fork it |
| [07 Contributing guide, templates and working links](../tickets/archive/open-source/ticket-07-contributing-and-links.md) | Outside contributors have no guide or templates, and 29 links are broken on GitHub |
| [08 Apache 2.0 licence](../tickets/archive/open-source/ticket-08-apache-licence.md) | With no licence, nobody may use, change or share the code |

[05 Rehearse the demo through OpenRouter](../tickets/open-source/ticket-05-openrouter-rehearsal.md) no longer blocks the announcement. The demo is rehearsed through `claude-code`, and [`DEMO.md`](PIPELINE/DEMO.md) says the OpenRouter path isn't yet. The ticket stays open.

## From other phases

Done in their own epics, but merged into `main` before going public:

| Ticket | Epic | Why |
|---|---|---|
| [Code factory phase 3 acceptance](../tickets/archive/code-factory/ticket-24-phase-3-acceptance.md) | `epic/code-factory-phase-3` | Checks a full run through the process tool lister, which is how a user's real server is listed |
| [Report each adapt run's model cost](../tickets/archive/mcp/ticket-45-cost-reporting.md) | `epic/adapt-phase-5` | Users pay for their own models; `factory` reports cost, `adapt` doesn't |

Not needed first: the other API phase 2, code factory phase 3 and adapt phase 5 tickets, and pipeline phase 1.

## Checklist

Decisions and repo settings, not code:

- [x] Licence agreed by all four contributors, and `LICENSE` added: [Apache 2.0](../LICENSE), [ticket 08](../tickets/archive/open-source/ticket-08-apache-licence.md)
- [x] Each contributor agrees to their commit email being public, or history is rewritten first: all agreed
- [x] Anthropic's terms checked for documenting `ADAPT_MODEL_PROVIDER=claude-code` publicly: they don't clearly allow a tool calling the user's own `claude -p` on their Claude plan, so the README, `DEMO.md` and the issue templates drop it. The code and the plans that describe it keep it
- [x] `SECURITY.md`: the code factory runs model-written code, what the safeguards are, what they don't stop, and how to report a vulnerability
- [x] `CONTRIBUTING.md`, from the workflow in `.claude/CLAUDE.md`, with issue and PR templates
- [x] README quick start for a stranger, and a status line: phase 0, Windows slower ([#154](https://github.com/Dylan-Will-Leo/self-maintaining-mcp/issues/154))
- [x] Every link in `README.md`, `plans/` and `.claude/` works from GitHub, apart from `plans/PIPELINE/WEB-UI.md`'s links to tickets on `epic/cli-ui`
- [x] Branch protection on `main`: PR required, `ci` must pass
- [ ] Repo description and topics set
- [ ] The open source phase merged into `main`
- [x] Both tickets from other phases merged into `main`
- [x] Repo made public
- [ ] Repo announced
