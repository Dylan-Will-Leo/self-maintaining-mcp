# Database and vector search for memory

Branch: `feature/code-factory-phase-2--vector-memory`, from `epic/code-factory-phase-2`. Ticket 17 of 17, the last. Depends on [learning loop](ticket-16-learning-loop.md).

## What is the problem we are trying to solve?

JSONL traces and capped lesson files work for a few servers and a few hundred runs. As history grows:
- the learning loop reads ever larger trace files;
- a specialist can't look up how it handled a similar finding before, unless that became a lesson.

## Who is impacted?

Specialists working on findings they have seen before on other servers, and the learning loop's run time and cost.

## What is the proposed solution?

Keep traces and past work items in a database with vector search, so the learning loop can query them and a specialist can retrieve similar past work items. Skills, lessons and server memory stay reviewed files in git.

## Technical approach

- Decide the store at the start of the ticket and record it in the plan: SQLite with a vector extension, or Postgres with `pgvector`. Prefer the one that runs in tests with no network and no service to start.
- `TraceSink` and the learning loop's reader gain a database implementation behind the same interfaces. The JSONL sink stays for tests and small installs.
- Embeddings are created through the model factory, from `config.models.embedding`. If OpenRouter doesn't serve an embedding model, decide the provider at the start of the ticket, and record it as an exception to the OpenRouter rule.
- A specialist gets a `find_similar_work` tool, which returns:
  - the 3 most similar past work items for its analyser;
  - their diff summaries and outcomes, never file contents.
- **Retrieved history is data, not instructions,** and it never changes skills or lessons by itself. Changes still go through the learning loop's PR.

## Decisions

Made with the user at the start of the ticket, and recorded in the plan's work history section:

- **Store:** SQLite through Node's built-in `node:sqlite`, with similarity ranked in code over one analyser's work items. It runs in tests with no install, network or service. Everything goes through the `WorkHistory` interface, with plain `TEXT` and `INTEGER` columns and embeddings as JSON arrays, so a Postgres and `pgvector` version can replace it when several clients share one store.
- **Embeddings:** OpenRouter serves them, so `createEmbeddings(config)` uses `config.models.embedding` through the model factory. No exception to the OpenRouter rule.
- **`find_similar_work`:** a `similar_work` data block the orchestrator fills before the specialist's step, not a tool the agent calls. Each step stays one model call.
- **`MemoryStore`** is unchanged: skills, lessons and server memory stay reviewed files in git, so it has nothing to move to the database.

## Definition of done

- [x] Tests written first (TDD) and passing, against a local or in-memory database
- [x] The trace sink and learning loop pass their existing tests against the database. `MemoryStore` reads only git files, so its tests pass unchanged
- [x] The similar work lookup returns the fixture work item most like a new one, for the same analyser only, and the specialist gets it as `similar_work`
- [x] Nothing in the database holds file contents or a fake secret from the fixtures
- [x] Typecheck, lint and tests pass
- [x] The store and embedding decision recorded in `plans/CODE-FACTORY/OVERVIEW.md`, and step 9 there matches what was built
