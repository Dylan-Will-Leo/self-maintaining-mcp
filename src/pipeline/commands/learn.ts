import { join } from 'node:path';
import {
  createFileMemoryStore,
  createGitClient,
  FIXTURE_CASES,
  type FixtureCase,
  type FixtureCheck,
  type FixtureCheckDeps,
  type MemoryAgent,
  type Run,
  runLearningLoop,
  type Trace,
} from '../../code-factory/index.js';
import { parseAdaptSettings } from '../../mcp/index.js';
import { type AgentConfig, loadAgentConfig } from '../../shared/index.js';
import { agentModels, type EmbeddingsFactory, type GitHubClientFactory, isMemoryAgent, MEMORY_AGENTS, type ModelFactory, openTraceStore, requireGitHubToken } from '../builders.js';
import { type CommandDeps, defineCommand, EXIT } from '../command.js';
import { DEFAULT_SETTINGS_PATH, readRequired } from '../folder-files.js';
import { loadServerFolder } from '../server-folder.js';

const USAGE = 'Usage: self-maintaining-mcp learn --agent <name> --repo <path> --github-repo <owner/name> [--server <dir>]... [--settings <adapt.yaml>]';

export type LearnDeps = CommandDeps & {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly run: Run;
  readonly fetch: typeof fetch;
  readonly sleep: (ms: number) => Promise<void>;
  readonly createModel: ModelFactory;
  readonly createEmbeddings: EmbeddingsFactory;
  readonly createGitHubClient: GitHubClientFactory;
  readonly createFixtureCheck: (agent: MemoryAgent, cases: readonly FixtureCase[], deps: FixtureCheckDeps) => FixtureCheck;
};

export const learn = defineCommand({
  usage: USAGE,
  options: { agent: { type: 'string' }, repo: { type: 'string' }, 'github-repo': { type: 'string' }, server: { type: 'string', multiple: true }, settings: { type: 'string' } },
  required: ['agent', 'repo', 'github-repo'],
  run: async ({ agent, repo, 'github-repo': githubRepo, server: servers = [], settings: settingsPath = DEFAULT_SETTINGS_PATH }, deps: LearnDeps) => {
    if (!isMemoryAgent(agent)) {
      deps.stderr(`${USAGE}\n--agent "${agent}" is not an agent with memory: ${MEMORY_AGENTS.join(', ')}`);
      return EXIT.usage;
    }
    const defaults = await readRequired(settingsPath, deps.readFile);
    const settings = parseAdaptSettings(defaults);
    const config = loadAgentConfig(deps.env);
    const github = deps.createGitHubClient({ token: requireGitHubToken(config, 'learn opens a pull request with the lessons'), fetch: deps.fetch, sleep: deps.sleep });
    const traces = await readTraces(servers, defaults, config, deps);
    const { models, prices } = agentModels(config, deps.createModel);
    const adapt = { settings, model: deps.createModel(config, 'analyser', settings.model) };
    const check = deps.createFixtureCheck(agent, FIXTURE_CASES, { root: repo, models, prices, adapt, run: deps.run, clock: deps.clock });
    const memory = createFileMemoryStore(join(repo, 'memory'));
    const result = await runLearningLoop(agent, { traces, model: deps.createModel(config, 'learner'), memory, check, repo, githubRepo, git: createGitClient(deps.run), github, clock: deps.clock });
    deps.stdout(JSON.stringify({ agent, patterns: result.patterns.length, kept: result.kept, dropped: result.dropped, ...(result.pullRequest === undefined ? {} : { pullRequest: result.pullRequest }) }));
    return EXIT.ok;
  },
});

async function readTraces(servers: readonly string[], defaults: string, config: AgentConfig, deps: LearnDeps): Promise<Trace[]> {
  const perServer = await Promise.all(
    servers.map(async (dir) => {
      const store = openTraceStore(await loadServerFolder(dir, { readFile: deps.readFile, defaults }), config, deps);
      try {
        return await store.readTraces();
      } finally {
        store.close();
      }
    }),
  );
  return perServer.flat();
}
