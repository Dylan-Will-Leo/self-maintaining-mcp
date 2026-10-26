# Response shapes: `shapeOf`

Branch: `feature/api-phase-0--response-shape`, from `epic/api-phase-0`. Phase 0, ticket 5 of 9. Depends on [source config and observation log](../archive/api/ticket-01-source-config-and-observation-log.md).

## What is the problem we are trying to solve?

Probes must record what a response looks like without recording what it says. A response body holds customer names and order totals, which must never land in the observation log. Both probes need the same rule, or one of them leaks.

## Who is impacted?

- The company, whose customers' data must not leave their API.
- Everyone building the probes and the `spec-drift` analyser.

## What is the proposed solution?

One function that turns a JSON body into a `ResponseShape`: field names and types, no values.

## Technical approach

- `src/api/response-shape.ts` exports `shapeOf(body: unknown): ResponseShape`.
- Rules:
  - Objects keep every key, each mapped to the shape of its value. Keys are sorted.
  - Arrays merge the shapes of all items into one `items` shape: an object field present in only some items is still listed. An empty array has no `items`.
  - Numbers are `integer` when `Number.isInteger`, else `number`. Mixed items widen to `number`.
  - Strings, booleans and `null` keep only their type.
  - Items whose types conflict (a string and an object) keep the first item's shape. The plan's open questions gain whether to model unions.
- Depth is capped at 32 levels, so a hostile response can't exhaust the stack. Deeper values become `{ type: 'object', properties: {} }`.

## Definition of done

- [ ] Tests written first (TDD) and passing
- [ ] Every `api/v1` recorded response gives a shape with no value from the response anywhere in its canonical JSON
- [ ] Array merging, integer widening and the depth cap each have a test
- [ ] Typecheck, lint and tests pass
- [ ] Plan open questions updated
