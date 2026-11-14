---
name: test
description: Write tests first (TDD) against fixtures and run them with Vitest for self-maintaining-mcp. Use when the user asks to create, scaffold or run tests, or to add a fixture.
argument-hint: "[file, function, test name, area, or 'fixture <name>']"
allowed-tools: Bash(npx vitest *), Bash(npm test *), Bash(npm run *), Bash(git status *), Bash(git restore fixtures/*), Read, Grep, Glob, Edit, Write
---

# Tests: TDD on Fixtures

We build tools for MCP servers and APIs. Every test runs against dummy MCP servers, API specs and logs in `fixtures/`, never the real network or real servers. New behavior is written test-first.

## Fixtures

```
fixtures/
  mcp/<name>/        # dummy MCP servers: server.ts + expected tools/resources
  api/<name>/        # dummy APIs: openapi.yaml + recorded responses (*.json)
  config/<name>/     # server.yaml + permissions.yaml for one MCP server
  logs/<name>.jsonl  # sample logs: MCP JSON-RPC traffic, API request logs, usage logs
  llm/<name>.json    # recorded model responses (OpenRouter, via LangChain)
```

- Each fixture is the **smallest thing that shows one situation**. Name it after the situation, not the test: `mcp/healthy`, `mcp/broken-schema`, `api/v1`, `api/v2-removed-endpoint`, `logs/rate-limited.jsonl`.
- Pairs of fixtures model change: `api/v1` → `api/v2-*`. A clean baseline (`mcp/healthy`, `api/v1`) always exists, for "not flagged" tests.
- Dummy MCP servers use `@modelcontextprotocol/sdk` and are connected in tests through the SDK's in-memory transport, not by spawning processes.
- Recorded responses are realistic (copied from real traffic, secrets replaced with obviously fake values), not hand-typed.
- Fixtures are read-only in tests. Tests that modify files copy the fixture into a temp dir first.
- Load fixtures through one helper (`test/fixtures.ts`: `loadApiFixture('v1')`, `connectMcpFixture('healthy')`), not ad-hoc paths.

## Writing Tests (TDD)

1. **Identify the target** from `$ARGUMENTS`: a file path, function name (search with Grep/Glob), or a behavior described in a ticket or plan.

2. **Check for existing tests first**: search for `<file>.test.ts`. If tests exist, read them and focus on uncovered scenarios. Don't duplicate.

3. **Pick or add the fixture**. Reuse an existing one if it shows the situation. Otherwise add the smallest new one and describe it in one line in `fixtures/README.md`.

4. **Write the failing test (red).** Place it next to the source: `src/mcp/diff-tools.ts` → `src/mcp/diff-tools.test.ts`. Cover at minimum:
   - The behavior flags/handles the problem fixture
   - The behavior does **not** flag the clean fixture. Precision matters more than recall: false positives erode trust
   - Invalid input → the documented error

5. **Run it and confirm it fails for the right reason** (assertion, not a typo or import error).

6. **Write the minimum code to pass (green)**, run again, then **refactor** with the tests green.

7. Show the user the test and fixture locations, and the run result.

### Template

```ts
import { describe, expect, it } from 'vitest';
import { loadApiFixture } from '../../test/fixtures.js';
import { diffSpec } from './diff-spec.js';

describe('diffSpec', () => {
  it('diffSpec_removedEndpoint_reportsBreakingChange', async () => {
    const before = await loadApiFixture('v1');
    const after = await loadApiFixture('v2-removed-endpoint');

    const result = diffSpec(before, after);

    expect(result.changes).toContainEqual(
      expect.objectContaining({ kind: 'removed', breaking: true }),
    );
  });

  it('diffSpec_sameSpec_reportsNoChanges', async () => {
    const spec = await loadApiFixture('v1');

    expect(diffSpec(spec, spec).changes).toEqual([]);
  });
});
```

MCP variant:

```ts
it('listTools_healthyServer_returnsDeclaredTools', async () => {
  const client = await connectMcpFixture('healthy');

  const { tools } = await client.listTools();

  expect(tools.map((t) => t.name)).toEqual(['get_weather', 'list_cities']);
});
```

## Running Tests

| Target | Command |
|---|---|
| Everything | `npm test` |
| One file | `npx vitest run src/mcp/diff-tools.test.ts` |
| One test | `npx vitest run src/mcp/diff-tools.test.ts -t "diffTools_removedTool_reportsBreakingChange"` |
| One area | `npx vitest run src/mcp` |
| Watch (TDD loop) | `npx vitest src/mcp/diff-tools.test.ts` |

**Run only the relevant tests locally**: the test files for what changed, or the area folder for a wider change (`npx vitest run src/code-factory`). Don't run `npm test` before every commit. The full suite is slow, and CI runs it on PRs into `main` and pushes to `main`.

If no argument is given, ask the user what to test. After a run, report pass/fail/skip counts. For failures, show the test name, the expected/received diff and the `file.ts:line`.

## Conventions

### Naming: `method_condition_expectedResult`
- `describe('<unit>')` per function or module, `it('<method>_<condition>_<expectedResult>')` per case, camelCase within each segment.
- Examples: `diffSpec_removedEndpoint_reportsBreakingChange`, `parseLog_emptyFile_returnsNoEntries`, `fetchSpec_rateLimited_retriesWithBackoff`.
- For MCP tools the method segment is the tool action: `callTool_unknownTool_returnsIsError`.

### Assertions
- `toEqual` on whole objects over field-by-field checks.
- `toContainEqual` / `expect.objectContaining` for collections, not loops with individual asserts.
- Errors: `expect(() => fn()).toThrow(InvalidSpec)` or `await expect(p).rejects.toThrow(...)`.
- Snapshots only for large stable outputs (generated code, rendered reports), stored inline when short.

### Fakes over mocks
Dependencies are passed in (see the `review` skill), so tests pass fakes: an in-memory MCP fixture, a fake clock, a fake `HttpClient` that serves `fixtures/api/*` responses. Use `vi.fn()` only to assert a call happened. Don't `vi.mock` modules: it hides wiring bugs and breaks when files move.

### HTTP and network
- No real network. A fake `HttpClient` (or `msw`) serves fixture responses.
- Always cover: success, 404/empty, 429 rate limit (retry/backoff), 5xx, malformed body.
- A test that passes only with internet access is a bug.

### LLM calls (LangChain + OpenRouter)
- No real OpenRouter calls in tests. A test that needs `OPENROUTER_API_KEY` is a bug.
- Pass a fake model from `test/fake-model.ts`. `createFakeModel({ '<analyser>': response })` answers structured output calls by name and records each call in `calls`. `inTurn(a, b)` answers the first call with `a` and the repair call with `b`. An `Error` response throws. `unusedModel()` throws if called, for code that must not call a model.
- Feed responses from `fixtures/llm/*` through `loadLlmFixture('<analyser>', 'valid' | 'malformed')`.
- Test our logic around the model, not the model's quality: prompt inputs, parsing, validation, retries, what happens next.
- Always cover: valid structured output, malformed/schema-violating output, empty or refusal output, 429/timeout from the provider.
- Recorded responses are copied from real OpenRouter runs, not hand-typed. Note the model ID in the fixture.

```ts
import { createFakeModel } from '../../../test/fake-model.js';

it('runAdapt_malformedModelOutput_keepsRuleFindings', async () => {
  const model = createFakeModel({ 'tool-naming': await loadLlmFixture('tool-naming', 'malformed') });

  const report = await runAdapt(ctx, { analysers: [createToolNamingAnalyser()], clock, model });

  expect(report.findings.map((f) => f.method)).toEqual(['rules']);
});
```

### Time and state
- Time-dependent logic takes an injected clock. Tests pass a fixed date, never rely on `Date.now()`. Avoid `vi.useFakeTimers` unless testing timers themselves.
- No shared mutable state between tests. Build what each test needs in the test or a helper.
- Temp files go in `fs.mkdtemp(os.tmpdir())`, cleaned up in `afterEach`.

### Test-helper naming
Helpers that build in-memory objects are `a<Thing>()` / `<thing>With<Variation>()`:

```ts
// Right
const aBreakingChange = (): Change => ({ ... });
const specWithEndpoints = (...paths: string[]): Spec => ({ ... });

// Wrong: verb-prefixed names that imply side effects the helper doesn't have
const createAndSaveChange = () => ...;
const buildSpec = () => ...;
```

### Redundant tests to avoid
- **Tests that restate wiring or types.** Don't test that a tool is registered or that a function exists. If wiring is wrong, every behavioral test already fails. The compiler checks types.
- **A lower-level test when a higher-level one covers the flow.** Don't add an end-to-end test for a module when a tool-level test already drives tool → module and asserts the outcome. Keep lower layers unit-scoped.

### Parameterized tests
Use `it.each` for input matrices (spec changes, log line formats, status codes) instead of copy-pasted tests.

## Debugging Tips

- **Many fixture tests fail at once**: check `git status fixtures/`. A test may have modified a fixture in place. Restore with `git restore fixtures/`.
- **MCP client hangs**: the fixture server wasn't connected to the same in-memory transport pair, or a handler never resolves. Add a test timeout, don't raise the global one.
- **Garbled JSON-RPC from a fixture server**: something wrote to stdout. Logs go to stderr.
- **`ENOTFOUND` / flaky timeout / 401 from OpenRouter**: a test is escaping to the real network or a real model.
- **Test fails only in the full run**: shared state between tests or a leftover temp file. Run the file alone to confirm.
