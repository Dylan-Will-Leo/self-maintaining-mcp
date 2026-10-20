# Project scaffold

Branch: `feature/adapt-fixtures--project-scaffold`, from `epic/adapt-fixtures`. Phase 0, ticket 1 of 6.

## What is the problem we are trying to solve?

The repo holds only docs. There is no `package.json`, TypeScript config, linter or test runner. CI checks that Markdown files exist and nothing else. No phase 0 code can be written or checked until the toolchain in `.claude/CLAUDE.md` exists.

## Who is impacted?

Everyone writing code in the repo, and CI.

## What is the proposed solution?

Add the TypeScript toolchain so that every command in `.claude/CLAUDE.md` `## Commands` works, and make CI run them.

## Technical approach

- `package.json`: `"type": "module"`, `engines.node` `>=24`, scripts `lint`, `typecheck`, `build`, `test`.
- Dependencies: `@modelcontextprotocol/sdk`, `zod`, `yaml`. Dev: `typescript`, `@types/node`, `vitest`, `eslint`, `typescript-eslint`, `tsx` (runs the fixture scripts).
- `tsconfig.json`: `strict`, `module`/`moduleResolution` `NodeNext`, includes `src`, `test` and `fixtures`. `tsconfig.build.json` builds `src` only.
- `eslint.config.js`: flat config with `typescript-eslint` strict rules, plus `no-console` except `console.error`. That enforces the "no stdout" rule.
- `vitest.config.ts`: `include: ['src/**/*.test.ts', 'test/**/*.test.ts']`.
- `src/mcp/index.ts`: the MCP public entry point, empty for now.
- `.github/workflows/ci.yml`: replace the Markdown checks with `actions/setup-node` (Node 24, npm cache), `npm ci`, `lint`, `typecheck`, `build`, `test`. Keep the OS matrix and the `ci` aggregate job.
- `.gitignore`: `node_modules/`, `dist/`, `coverage/`.

## Definition of done

- [x] One smoke test, `test/toolchain.test.ts`, passes, so `vitest run` doesn't fail on zero tests
- [x] `npm ci`, `npm run lint`, `npm run typecheck`, `npm run build` and `npm test` pass locally
- [x] CI is green on Ubuntu, Windows and macOS
- [x] A `console.log` in `src/` fails lint
- [x] Any command that differs from `.claude/CLAUDE.md` `## Commands` is updated there

## Out of scope

- LangChain and OpenRouter packages — not needed until phase 3.
