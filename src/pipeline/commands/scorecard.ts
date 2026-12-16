import { scoreAgents, type Trace } from '../../code-factory/index.js';
import { loadAgentConfig } from '../../shared/index.js';
import { type EmbeddingsFactory, openTraceStore } from '../builders.js';
import { type CommandDeps, defineCommand, EXIT } from '../command.js';
import { DEFAULT_SETTINGS_PATH, readRequired } from '../folder-files.js';
import { loadServerFolder } from '../server-folder.js';

const USAGE = 'Usage: self-maintaining-mcp scorecard --server <dir>... [--since <iso>] [--until <iso>] [--settings <adapt.yaml>]';

export type ScorecardDeps = CommandDeps & {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly createEmbeddings: EmbeddingsFactory;
};

export const scorecard = defineCommand({
  summary: 'Score each agent from the traces of every server folder',
  usage: USAGE,
  options: { server: { type: 'string', multiple: true }, since: { type: 'string' }, until: { type: 'string' }, settings: { type: 'string' } },
  required: ['server'],
  run: async ({ server: servers, since, until, settings = DEFAULT_SETTINGS_PATH }, deps: ScorecardDeps) => {
    const window = { ...(since === undefined ? {} : { from: since }), ...(until === undefined ? {} : { to: until }) };
    if (Object.values(window).some((iso) => Number.isNaN(Date.parse(iso)))) {
      deps.stderr(`${USAGE}\n--since and --until take an ISO 8601 time`);
      return EXIT.usage;
    }
    const defaults = await readRequired(settings, deps.readFile);
    const config = loadAgentConfig(deps.env);
    const traces: Trace[] = [];
    for (const dir of servers) {
      const store = openTraceStore(await loadServerFolder(dir, { readFile: deps.readFile, defaults }), config, deps);
      try {
        traces.push(...(await store.readTraces()));
      } finally {
        store.close();
      }
    }
    deps.stdout(JSON.stringify({ window, scores: scoreAgents(traces, window) }));
    return EXIT.ok;
  },
});
