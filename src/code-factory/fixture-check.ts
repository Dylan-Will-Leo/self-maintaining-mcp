import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { parseSpecSettings } from '../api/index.js';
import { type AdaptSettings, parseUsageLog } from '../mcp/index.js';
import { type Clock, createMemoryDeadLetterSink, type ModelPrice, type SecretRules } from '../shared/index.js';
import { createGitClient, type GitClient, type Run } from './git-client.js';
import type { GitHubClient } from './github-client.js';
import { buildWorkItems } from './intake.js';
import type { FixtureCheck, FixtureResult } from './learning-loop.js';
import type { MemoryAgent, MemoryStore } from './memory-store.js';
import { createProcessToolLister } from './process-tool-lister.js';
import { createRepoFixture, type RepoFixtureInput } from './repo-fixture.js';
import type { ApiRerunDeps, ToolLister } from './rerun.js';
import { runCodeFactory } from './run-code-factory.js';
import { createMemoryTraceSink } from './trace.js';

export const DEFAULT_FIXTURE_CHECK_COST_USD = 2;

export type FixtureCase = {
  readonly fixture: string;  // the name in FixtureResult
  readonly report: string;  // under fixtures/reports/
  readonly logs: string;  // the usage log the report was built from, under fixtures/logs/
  readonly repo: RepoFixtureInput;
  readonly spec?: string;  // a spec report's new API spec: an api/ fixture
};

export type FixtureCheckDeps = {
  readonly root: string;  // this repo's checkout, which holds fixtures/ and node_modules/
  readonly models: Readonly<Record<MemoryAgent, BaseChatModel>>;
  readonly prices: Readonly<Record<MemoryAgent, ModelPrice>>;
  readonly adapt: { readonly settings: AdaptSettings; readonly model: BaseChatModel };
  readonly run: Run;
  readonly clock: Clock;
  readonly tools?: ToolLister;  // defaults to fixtureRepoToolLister
  readonly maxCostUsd?: number;  // for the whole check, split evenly between the cases it runs
};

const NO_PULL_REQUESTS: GitHubClient = {
  openPullRequest: () => Promise.resolve('fixture-check: no pull request opened'),
  getPullRequest: () => Promise.reject(new Error('the fixture check opens no pull requests')),
  listReviewComments: () => Promise.reject(new Error('the fixture check opens no pull requests')),
  replyToReviewComment: () => Promise.reject(new Error('the fixture check opens no pull requests')),
};

// Lists a fixture repo's tools by serving its src/server.ts through fixtures/mcp/stdio.ts, with the tsx its linked node_modules holds.
export const fixtureRepoToolLister = (root: string, rules: SecretRules): ToolLister =>
  createProcessToolLister({ command: [process.execPath, '--import', 'tsx', join(root, 'fixtures', 'mcp', 'stdio.ts'), 'src/server.ts'], rules });

// Runs the agent's own cases, or every case for tester and reviewer, each in a fresh fixture repo with the given memory.
export function createFixtureCheck(agent: MemoryAgent, cases: readonly FixtureCase[], deps: FixtureCheckDeps): FixtureCheck {
  const fixture = (...path: string[]) => join(deps.root, 'fixtures', ...path);
  const tools = deps.tools ?? fixtureRepoToolLister(deps.root, deps.adapt.settings.analysers['secret-exposure']);
  const git = { ...createGitClient(deps.run), push: () => Promise.resolve() };

  return async (memory) => {
    const loaded = await Promise.all(cases.map(async (c) => ({ case: c, report: JSON.parse(await readFile(fixture('reports', c.report), 'utf8')) as unknown })));
    const selected = loaded.filter(({ report }) => agent === 'tester' || agent === 'reviewer' || buildWorkItems([report]).workItems.some((w) => w.specialist === agent));
    const maxCostUsd = (deps.maxCostUsd ?? DEFAULT_FIXTURE_CHECK_COST_USD) / Math.max(selected.length, 1);
    const results: FixtureResult[] = [];
    for (const { case: c, report } of selected) results.push(await runCase(c, report, memory, { ...deps, tools, git, maxCostUsd, fixture }));
    return results;
  };
}

type CaseDeps = FixtureCheckDeps & {
  readonly tools: ToolLister;
  readonly git: GitClient;
  readonly maxCostUsd: number;
  readonly fixture: (...path: string[]) => string;
};

async function runCase(c: FixtureCase, report: unknown, memory: MemoryStore, deps: CaseDeps): Promise<FixtureResult> {
  const [repo, events, api] = await Promise.all([
    createRepoFixture(c.repo, deps),
    readFile(deps.fixture('logs', `${c.logs}.jsonl`), 'utf8').then(parseUsageLog),
    c.spec === undefined ? undefined : readApiRerunDeps(c.spec, deps),
  ]);
  try {
    const run = await runCodeFactory(
      { reports: [report], repo: repo.path, githubRepo: 'fixture-check/no-repo' },
      {
        models: deps.models,
        prices: deps.prices,
        budget: { maxWorkItems: 1, maxCostUsd: deps.maxCostUsd },
        run: deps.run,
        git: deps.git,
        github: NO_PULL_REQUESTS,
        memory,
        tools: deps.tools,
        adapt: { ...deps.adapt, events },
        ...(api === undefined ? {} : { api }),
        clock: deps.clock,
        deadLetters: createMemoryDeadLetterSink(),
        traces: createMemoryTraceSink(),
      },
    );
    const [outcome] = run.outcomes;
    return outcome?.status === 'committed' ? { fixture: c.fixture, passed: true, reviewRounds: outcome.reviewRounds } : { fixture: c.fixture, passed: false, reviewRounds: 0 };
  } finally {
    await repo.cleanup();
  }
}

async function readApiRerunDeps(spec: string, deps: CaseDeps): Promise<ApiRerunDeps> {
  const [text, settings] = await Promise.all([readFile(deps.fixture('api', spec, 'openapi.yaml'), 'utf8'), readFile(join(deps.root, 'config', 'spec.yaml'), 'utf8')]);
  return { spec: text, settings: parseSpecSettings(settings) };
}
