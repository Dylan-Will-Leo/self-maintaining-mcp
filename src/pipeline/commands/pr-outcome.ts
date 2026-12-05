import { z } from 'zod';
import { type PullRequestRun, PullRequestRunSchema, recordPullRequestOutcome } from '../../code-factory/index.js';
import { errorReason, loadAgentConfig } from '../../shared/index.js';
import { type EmbeddingsFactory, type GitHubClientFactory, openTraceStore, requireGitHubToken } from '../builders.js';
import { type CommandDeps, defineCommand, EXIT } from '../command.js';
import { DEFAULT_SETTINGS_PATH, readRequired } from '../folder-files.js';
import { InvalidServerFolder } from '../invalid-server-folder.js';
import { loadServerFolder } from '../server-folder.js';

const USAGE = 'Usage: self-maintaining-mcp pr-outcome --server <dir> --run <runs/id.json> [--settings <adapt.yaml>]';

export type PrOutcomeDeps = CommandDeps & {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetch: typeof fetch;
  readonly sleep: (ms: number) => Promise<void>;
  readonly createEmbeddings: EmbeddingsFactory;
  readonly createGitHubClient: GitHubClientFactory;
};

export const prOutcome = defineCommand({
  usage: USAGE,
  options: { server: { type: 'string' }, run: { type: 'string' }, settings: { type: 'string' } },
  required: ['server', 'run'],
  run: async ({ server, run: runPath, settings = DEFAULT_SETTINGS_PATH }, deps: PrOutcomeDeps) => {
    const folder = await loadServerFolder(server, { readFile: deps.readFile, defaults: await readRequired(settings, deps.readFile) });
    const config = loadAgentConfig(deps.env);
    const github = deps.createGitHubClient({ token: requireGitHubToken(config, 'pr-outcome reads the pull request from GitHub'), fetch: deps.fetch, sleep: deps.sleep });
    const run = await readRun(runPath, deps);
    const store = openTraceStore(folder, config, deps);
    try {
      const written = await recordPullRequestOutcome(run, { github, traces: store.traces, clock: deps.clock, rules: folder.settings.analysers['secret-exposure'] });
      deps.stdout(JSON.stringify({ run: run.id, ...(run.pullRequest === undefined ? {} : { pullRequest: run.pullRequest }), recorded: written.length }));
    } finally {
      store.close();
    }
    return EXIT.ok;
  },
});

async function readRun(path: string, deps: PrOutcomeDeps): Promise<PullRequestRun> {
  const text = await readRequired(path, deps.readFile);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw new InvalidServerFolder(path, `not JSON: ${errorReason(error)}`, { cause: error });
  }
  const result = PullRequestRunSchema.safeParse(json);
  if (!result.success) throw new InvalidServerFolder(path, z.prettifyError(result.error).replaceAll('\n', ' '), { cause: result.error });
  return result.data;
}
