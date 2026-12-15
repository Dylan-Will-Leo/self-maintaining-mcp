# CI checks for a public repo

Branch: `feature/open-source--public-repo-ci`, from `epic/open-source`. Open source phase, ticket 3. See [`plans/OPEN-SOURCE.md`](../../../plans/OPEN-SOURCE.md).

## What is the problem we are trying to solve?

CI runs lint, typecheck, build and tests. Nothing stops a secret from being committed, and nothing checks that a new dependency's licence is compatible with ours. Once the repo is public, a committed key is exposed the moment it's pushed, and outside contributors will add dependencies.

## Who is impacted?

Everyone who contributes, and the project once its history is public.

## What is the proposed solution?

Two new CI checks, on the same triggers as today:
- a secret scan of the PR's commits, which fails on anything that looks like a real key
- a licence check of production dependencies against an allowlist

## Technical approach

- `.github/workflows/ci.yml`: a `secrets` job with `gitleaks` (pinned by version and checksum), configured in `.gitleaks.toml` to allow the obviously fake fixture values (`fake-…`, `sk_live_FAKE…`, `xoxb-fake…`).
- A `licences` job: `npx license-checker --production --onlyAllow` with the allowlist (MIT, Apache-2.0, ISC, BSD-2-Clause, BSD-3-Clause, 0BSD, and whatever the current tree needs after review).
- Both feed the `ci` job, so a failure fails `ci`.
- One local run of `gitleaks` over the full history before the repo goes public. The result goes in the PR, not the repo.

## Definition of done

- [x] The secret scan passes on the current tree and fails on a branch with a fake-looking-real key (shown in the PR, then removed)
- [x] The licence check passes on the current dependencies; any exception is named and justified in the PR
- [x] A full-history `gitleaks` run is clean, or its findings are dealt with
- [x] `.claude/CLAUDE.md` `## Commands` and the CI note list the new checks
