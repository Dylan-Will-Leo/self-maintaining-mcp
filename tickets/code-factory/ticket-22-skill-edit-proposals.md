# Learning loop proposes analyser skill edits

Branch: `feature/code-factory-phase-3--skill-edits`, from `epic/code-factory-phase-3`. Phase 3, ticket 22. Depends on [fixture check](../archive/code-factory/ticket-19-fixture-check.md).

## What is the problem we are trying to solve?

Lessons are capped at 50 and the weakest is replaced. A lesson that holds across many runs belongs in the analyser skill, `skills/<analyser>.md`, which isn't capped and is loaded only for that analyser. Today a person has to notice and move it by hand.

## Who is impacted?

Specialists, whose lessons file fills with rules that belong to one analyser, and the maintainers who curate memory.

## What is the proposed solution?

The learning loop proposes promoting a lesson to an analyser skill when every source trace is for one analyser and the lesson has survived several lesson versions. The PR adds the rule to the skill and removes the lesson, and a person approves it.

## Technical approach

- New proposal kind: `{ kind: 'promote-lesson'; lesson; analyser; sources }`.
- Candidates, by rules: the lesson's sources all belong to one analyser, it has at least `promoteMinSources` sources (default 5), and it was added at least `promoteMinVersions` lesson versions ago (default 3). Both join `DEFAULT_LEARNING_OPTIONS`.
- The `learner` model rewrites the skill section to hold the rule, returning the whole new skill file, validated with zod: frontmatter unchanged except `version` bumped, and every heading of the old skill kept. Output that drops a heading is dropped with its reason.
- The fixture check runs with the new skill and the lesson removed, together.
- The PR diff shows the skill change and the lesson removal in one commit per agent.

## Out of scope

- Editing an agent's `SKILL.md` — its role and rules stay hand-written.

## Definition of done

- [ ] Tests written first (TDD): a lesson with 5 sources on one analyser across 3 versions is proposed for promotion; one spread across two analysers is not
- [ ] Learner output that drops a skill heading or changes other frontmatter is dropped with its reason
- [ ] A promotion that fails the fixture check is dropped
- [ ] Typecheck, lint and the relevant tests pass
- [ ] Code factory `### Learning loop` updated
