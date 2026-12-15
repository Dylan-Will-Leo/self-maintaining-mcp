# Apache 2.0 licence

Branch: `feature/open-source--licence`, from `feature/open-source--contributing` until that merges into `epic/open-source`. Open source phase, ticket 8. See [`plans/OPEN-SOURCE.md`](../../../plans/OPEN-SOURCE.md).

## What is the problem we are trying to solve?

The repo is public with no licence, so nobody may use, change or share the code. `package.json` says `UNLICENSED`, and the README and `CONTRIBUTING.md` say the licence is still being decided.

## Who is impacted?

Everyone who wants to use or fork the tool, and every outside contributor.

## Why it's important or urgent?

It's the first item on the open source checklist, and the last decision blocking the announcement.

## What is the proposed solution?

The contributors chose Apache 2.0: permissive like MIT, with an explicit patent grant and a clause that licenses contributions on the same terms, so no contributor agreement is needed.

## Technical approach

- `LICENSE`: the unmodified Apache 2.0 text from apache.org. `package.json` `files` already ships it.
- `package.json` `license`: `Apache-2.0`.
- README status line and `CONTRIBUTING.md` say the licence.
- `plans/OPEN-SOURCE.md`: tick the licence and the commit email items. All contributors agreed to both.

### Out of scope

- A `NOTICE` file and per-file licence headers: Apache 2.0 needs neither, and the `review` skill forbids headers in source files.

## Definition of done

- [x] `LICENSE` holds the Apache 2.0 text, and `package.json` says `Apache-2.0`
- [x] README and `CONTRIBUTING.md` name the licence
- [x] `plans/OPEN-SOURCE.md` ticks the licence and commit email items
- [x] Lint passes, and `npm pack` includes `LICENSE`
