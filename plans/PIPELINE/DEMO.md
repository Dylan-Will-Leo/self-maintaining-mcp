# Demo

The whole loop on one MCP server, `orders`: its upstream API changes, the CLI reports what breaks and what to fix in the server, and the code factory writes the fixes as commits on a branch. About 2 minutes end to end. Run every command from this repo's root.

## Set up

```sh
npm ci && npm run build
npm run demo:setup -- --out ~/demo
SERVER=~/demo/servers/orders
```

`demo:setup` refuses a folder that isn't empty. It writes:

| Path | What it is |
|---|---|
| `repos/orders-mcp/` | the `orders` MCP server as a git repo, one commit on `main`. Its `list_orders` tool has a loose input schema |
| `servers/orders/` | its server folder: `pipeline.yaml` naming the repo, `api.yaml`, a usage log where agents overuse `list_orders`, and the `v1` API spec as the last spec seen |

Models go through OpenRouter:

```sh
export OPENROUTER_API_KEY=<your key>
export ADAPT_MODEL_ANALYSER=anthropic/claude-haiku-5.5 ADAPT_MODEL_TESTER=anthropic/claude-sonnet-5.5
export ADAPT_MODEL_CODER=anthropic/claude-sonnet-5.5 ADAPT_MODEL_REVIEWER=anthropic/claude-opus-5.5
export ADAPT_MODEL_PRICES='{"anthropic/claude-haiku-5.5":{"input":0.1,"output":0.5},"anthropic/claude-sonnet-5.5":{"input":2,"output":10},"anthropic/claude-opus-5.5":{"input":4,"output":20}}'
```

Each role takes an OpenRouter model id; the plan's choice is a sonnet coder and an opus reviewer. `ADAPT_MODEL_PRICES` lets `--max-cost` stop a run. This path has not been rehearsed with real calls yet.

The rehearsal below ran every role on `haiku` through the maintainers' local Claude Code provider, not OpenRouter.

## Script

### 1. The API changed

```sh
node dist/bin.js collect-spec --spec fixtures/api/v2-required-field/openapi.yaml --ref demo-v2 --out $SERVER/observations.jsonl
```

Records version 2 of the API spec, as the company's CI would on each release. Prints nothing.

### 2. What breaks

```sh
node dist/bin.js spec --server $SERVER
```

Compares the new spec with the one the server was built against. No model call. Expect one critical finding: `create_refund` doesn't send the newly required `reason`. Show `$SERVER/reports/<date>-spec.md`.

### 3. What to fix in the server

```sh
node dist/bin.js adapt --server $SERVER
```

Reads the usage log, tool definitions, config and permissions. The rules find `list_orders`' loose schema and a description changed since it was approved, and grants for `alice` and `support-bot` unused for 28 days. 9 model steps look for the rest. Expect 4 findings: 1 critical, 2 medium, 1 low. Show `$SERVER/reports/<date>-adapt.md`. Add `--rules-only` to skip the models.

### 4. The fixes

```sh
node dist/bin.js factory --server $SERVER --report $SERVER/reports/<date>-spec.json --report $SERVER/reports/<date>-adapt.json --dry-run --max-cost 1
git -C ~/demo/repos/orders-mcp log -p main..code-factory/orders-<date>
```

One work item per fix. For each, a tester writes a failing test, a specialist changes the code until it passes, and a reviewer approves or asks for changes. A work item that passes is committed on a `code-factory/` branch; `--dry-run` never pushes or opens a PR. A fix that isn't safe to automate, or that no test can show, is left for a person, with the reason. Expect a commit fixing `list_orders`' schema, a commit making `create_refund` send `reason`, a commit moving the API snapshot to 2.0.0, and 2 work items left for a person. Exits `1` when any work item was dead-lettered. The run's details are in `$SERVER/runs/<id>.json`.

### 5. Optional: a real draft PR

Point `githubRepo` in `pipeline.yaml` at a throwaway GitHub repo you own, add it as the demo repo's `origin`, set `GITHUB_TOKEN`, and run step 4 without `--dry-run`.

### 6. Optional: the web UI

```sh
node dist/bin.js ui --servers ~/demo/servers
```

Open the URL it prints: it holds a token for this run only, and nothing outside the machine can reach it. The first page lists the `orders` folder with its newest `spec` and `adapt` reports. Open the `adapt` report for the same findings as step 3, with their evidence and suggestions. On the folder's page, open `adapt`, tick `--rules-only` and run it: the page shows the CLI line it runs, then a link to the report. "send to factory" on a report fills in step 4's command as a dry run; the page asks you to type `orders` before anything that pushes. Ctrl-C stops it.

## When a step dead-letters

A dead letter is a model call whose output failed validation, or a work item that failed a step. The run carries on without it.

- `adapt`: the report's `deadLetters` and `$SERVER/dead-letters.jsonl` name the analyser and the reason. Rerun, or use `--rules-only`.
- `factory`: the outcome names the agent, the step and the reason. `the patch does not apply` means the model wrote a diff `git apply` refuses. Rerun the step.

## Rehearsal

Run on 2026-12-04 with every role on `haiku` through `claude-code`, after the fixes below. Tokens include the CLI's own prompt, about 2,400 per call.

| Step | Duration | Model calls | Input tokens | Output tokens | Cost at list price |
|---|---|---|---|---|---|
| `collect-spec` | 1 s | 0 | | | |
| `spec` | under 1 s | 0 | | | |
| `adapt` | 5 s | 9 | 21,714 | 1,516 | $0.003 |
| `factory --dry-run` | 52 s | 6 | 47,766 | 8,787 | $0.009 |

No step dead-lettered. `factory` exited `0` with 4 work items and 2 commits on `code-factory/orders-<date>`:

- `fix(list_orders): tool-schema`: types `list_orders`' input schema, with a new test. `npm test`, lint and typecheck pass, and the analyser rerun finds nothing left.
- `chore(api-snapshot): move to 2.0.0`, in its own commit.
- 3 work items left for a person, each with a reason: the two unused grants live in `permissions.yaml`, which no test through the server can observe, and the `create_refund` change, where the tester found no `reason` field in the worktree's `api-snapshot.yaml`.

The first rehearsal, before the fixes, committed 1 work item of 4 and dead-lettered 2. It found two problems, both fixed and tested against the recorded responses:

- The model miscounted the line totals in a diff's hunk headers, so `git apply` cut a test file short or refused the patch. Patches now apply with `--recount`, which ignores those totals.
- The tester had no way to say no test could show a finding, so it wrote its reason where the patch goes. It can now return `needsPerson`, as the specialist does.

On 2026-12-08, after the tester and specialist got the new spec, the `create_refund` work item alone (`factory` with only the spec report, `haiku` through `claude-code`) committed: 5 calls, one of them a review round that asked for `reason` to be passed through, 46,214 input and 12,118 output tokens, $0.011 at list price, 72 s.

## Recording the demo GIF

`docs/demo.gif` is recorded from [`scripts/demo.tape`](../../scripts/demo.tape) with [vhs](https://github.com/charmbracelet/vhs) (`brew install vhs`):

```sh
npm run build
export ADAPT_MODEL_PROVIDER=claude-code
export ADAPT_MODEL_ANALYSER=haiku ADAPT_MODEL_CODER=haiku ADAPT_MODEL_TESTER=haiku ADAPT_MODEL_REVIEWER=haiku
export ADAPT_MODEL_PRICES='{"haiku":{"input":0.1,"output":0.5}}'
npm run demo:record
```

`demo:record` sets up a fresh demo folder in a temp folder, records the changed API, and runs the tape: the shell's banner, `spec`, `adapt --rules-only` and `factory --report latest --dry-run`. It prints what `factory` spent, fails if the GIF is over 2 MB, and deletes the folder. Only `factory` calls a model.

Recorded on 2026-12-13, every role on `haiku` through `claude-code`. The first take was dropped: the tester's output for `create_refund` failed validation, so the work item failed. The second take is the GIF: 2 commits, `create_refund` after one review round and `list_orders`, and both unused grants left for a person, in 108 s.

| Take | Input tokens | Output tokens | Cost at list price |
|---|---|---|---|
| 1, dropped | 59,145 | 11,401 | $0.012 |
| 2, kept | 89,222 | 18,994 | $0.018 |

Re-record when the shell's or a summary's output changes. Check the last frame before committing: a run with a failed work item makes a poor demo, so take it again.

### Editing the recording

`docs/demo.gif` is an edit of the raw recording, an MP4 of the tape (add `Output <file>.mp4` to `scripts/demo.tape`). [`scripts/demo-edit/edit.sh`](../../scripts/demo-edit/edit.sh) makes it. It needs ffmpeg and uv:

```sh
scripts/demo-edit/edit.sh <raw.mp4>
```

| Step | What it does |
|---|---|
| Retime | Typing and the `spec` and `adapt` output at 1.3x, the `factory` run at 15x, then the summary at 1x with a 1.2 s hold |
| [`steady-cursor.py`](../../scripts/demo-edit/steady-cursor.py) | Draws the cursor in frames where it blinked off, and fades in each change bigger than typing over 7 frames |
| Clips | One MP4 per command in `docs/demo/`: `1-launch`, `2-spec`, `3-adapt` and `4-factory`, each cut just before its command is typed, for editing a longer video |
| GIF | Fades in and out, 1280 wide at 15 fps, on a palette of the theme's colours from [`palette.py`](../../scripts/demo-edit/palette.py). Fails over 2 MB |

The cut points at the top of `edit.sh` are for the 2026-12-13 take. Measure them again for a new take.

### The README's screenshots

The README shows three stills of the same take instead of the GIF, in `docs/images/`: `demo-spec.png` (banner and `spec`), `demo-adapt.png` and `demo-factory.png`. Each is a full-width crop of a final frame at 2560 px, 2x the tape's 1280, with 64 px of the theme's background (`#1d1d2d`) above and below. `demo-spec.png` is from the last frame of `docs/demo/2-spec.mp4`, the other two from the last frame of the raw recording:

```sh
ffmpeg -sseof -0.2 -i <raw.mp4> -frames:v 1 -update 1 last.png
ffmpeg -i last.png -vf "crop=2560:450:0:918,pad=iw:ih+128:0:64:color=0x1d1d2d" docs/images/demo-factory.png
```

The crop offsets are for the 2026-12-13 take: `spec` 820 px from y 50, `adapt` 376 px from y 532, `factory` 450 px from y 918. Retake the stills with the GIF.

`docs/images/web-ui-report.png` is the web UI's `adapt` report page from step 6, after steps 1 to 3 with `--rules-only`: a 1200 by 677 viewport at 2x, taken with Playwright's screenshot. Retake it when the page's look changes.
