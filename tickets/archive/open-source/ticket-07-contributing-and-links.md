# Contributing guide, templates and working links

Branch: `feature/open-source--contributing`, from `epic/open-source`. Open source phase, ticket 7. See [`plans/OPEN-SOURCE.md`](../../../plans/OPEN-SOURCE.md).

## What is the problem we are trying to solve?

The repo is public, but an outside contributor has no `CONTRIBUTING.md`, no issue templates and no PR template: the workflow lives only in `.claude/CLAUDE.md` and the `ticket` and `pr` skills. 29 relative links in `plans/` and `tickets/` don't resolve on GitHub, most of them left behind when tickets moved to `tickets/archive/`. The README documents `ADAPT_MODEL_PROVIDER=claude-code`, which Anthropic's terms don't clearly allow. Tickets 01 and 04 met their last definition of done item, Windows CI, on the epic PR (#175) but were never archived.

## Who is impacted?

Outside contributors opening issues and PRs, and anyone reading the plans on GitHub.

## Why it's important or urgent?

These are the open source checklist items still open that need no decision from the contributors: `CONTRIBUTING.md` with templates, working links, and the Anthropic terms check.

## What is the proposed solution?

- `CONTRIBUTING.md`: how to fork, build, test, pick or file a ticket, branch, and open a PR, taken from `.claude/CLAUDE.md`.
- `.github/pull_request_template.md`: the sections from the `pr` skill.
- `.github/ISSUE_TEMPLATE/`: a bug report and a feature request from the ticket format, and a `config.yml` that sends vulnerabilities to private reporting.
- Fix every broken relative link on `main`.
- Drop `ADAPT_MODEL_PROVIDER=claude-code` from the README, `plans/PIPELINE/DEMO.md` and the issue templates: Anthropic's terms don't clearly allow a tool to call the user's own `claude -p` on their Claude plan. The code and the plans that describe it keep it.
- Archive tickets 01 and 04, and update `plans/OPEN-SOURCE.md`, where ticket 05 no longer blocks the announcement.

### Out of scope

- Links in `plans/PIPELINE/WEB-UI.md` and `tickets/pipeline/` tickets 18, 20 and 21 to tickets 10, 11 and 12: those tickets are on `epic/cli-ui`, and the links resolve once it merges.
- `LICENSE` and the commit email sign-off: they need the contributors' decision.
- Ticket 05, the OpenRouter rehearsal: no longer blocks the announcement.

## Definition of done

- [x] `CONTRIBUTING.md` covers fork, build, test, tickets, branches, commits and PRs, and links `.claude/CLAUDE.md` for the full rules
- [x] A PR template and bug and feature issue templates under `.github/`, blank issues allowed, vulnerabilities sent to private reporting
- [x] README links `CONTRIBUTING.md`; `.claude/MAP.md` lists the new files
- [x] Every relative link on `main` resolves, apart from the `epic/cli-ui` ones above
- [x] The README, `DEMO.md` and the issue templates don't mention `claude-code`
- [x] Tickets 01 and 04 archived; `plans/OPEN-SOURCE.md` links and checklist updated
- [x] Lint passes
