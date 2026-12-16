import { join } from 'node:path';
import {
  createFileMemoryStore,
  createGitClient,
  FIXTURE_CASES,
  type FixtureCase,
  type FixtureCheck,
  type FixtureCheckDeps,
  type ExampleDeps,
  type MemoryAgent,
  type Run,
  runLearningLoop,
  SPECIALIST_NAMES,
  type Trace,
} from '../../code-factory/index.js';
import { parseAdaptSettings } from '../../mcp/index.js';
import { type AgentConfig, loadAgentConfig } from '../../shared/index.js';
import { agentModels, type EmbeddingsFactory, type GitHubClientFactory, isMemoryAgent, MEMORY_AGENTS, type ModelFactory, openTraceStore, requireGitHubToken } from '../builders.js';
import { type CommandDeps, defineCommand, EXIT } from '../command.js';
import { DEFAULT_SETTINGS_PATH, readRequired } from '../folder-files.js';
import { loadServerFolder, type ServerFolder } from '../server-folder.js';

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
  summary: 'Propose memory edits for one agent from its traces, as a pull request on this repo',
  confirm: 'always',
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
    const folders = await Promise.all(servers.map((dir) => loadServerFolder(dir, { readFile: deps.readFile, defaults })));
    const traces = await readTraces(folders, config, deps);
    const { models, prices } = agentModels(config, deps.createModel);
    const adapt = { settings, model: deps.createModel(config, 'analyser', settings.model) };
    const check = deps.createFixtureCheck(agent, FIXTURE_CASES, { root: repo, models, prices, adapt, run: deps.run, clock: deps.clock });
    const memory = createFileMemoryStore(join(repo, 'memory'));
    const examples: ExampleDeps | undefined = (SPECIALIST_NAMES as readonly string[]).includes(agent) ? { serverRepos: new Map(folders.map((folder) => [folder.repo.config.name, folder.pipeline.repo])), rules: settings.analysers['secret-exposure'] } : undefined;
    const result = await runLearningLoop(agent, { traces, model: deps.createModel(config, 'learner'), memory, check, repo, githubRepo, git: createGitClient(deps.run), github, clock: deps.clock, ...(examples === undefined ? {} : { examples }) });
    deps.stdout(JSON.stringify({ agent, patterns: result.patterns.length, kept: result.kept, dropped: result.dropped, ...(result.pullRequest === undefined ? {} : { pullRequest: result.pullRequest }) }));
    return EXIT.ok;
  },
});

async function readTraces(folders: readonly ServerFolder[], config: AgentConfig, deps: LearnDeps): Promise<Trace[]> {
  const perServer = await Promise.all(
    folders.map(async (folder) => {
      const store = openTraceStore(folder, config, deps);
      try {
        return await store.readTraces();
      } finally {
        store.close();
      }
    }),
  );
  return perServer.flat();
}
