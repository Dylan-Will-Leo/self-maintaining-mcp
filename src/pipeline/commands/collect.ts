import { parse } from 'yaml';
import {
  type ApiSourceConfig,
  ApiSourceConfigSchema,
  InvalidApiInput,
  type Observation,
  type ObservationSink,
  parseApiInput,
  parseObservationLog,
  phase0Collectors,
  runCollectors,
} from '../../api/index.js';
import { type Clock, errorReason } from '../../shared/index.js';
import { defineCommand, EXIT } from '../command.js';
import { InvalidServerFolder } from '../invalid-server-folder.js';
import { serverFolderPaths } from '../server-folder.js';

const USAGE = [
  'Usage: self-maintaining-mcp collect --server <dir> [--gateway-log <access.jsonl>]',
  'Usage: self-maintaining-mcp collect --config <api.yaml> --log <observations.jsonl> [--gateway-log <access.jsonl>]  (deprecated)',
].join('\n');

const DEPRECATED = '--config and --log are deprecated: use --server <dir>. They are removed in PIPELINE phase 0 acceptance.';

export type CollectDeps = {
  readonly clock: Clock;
  readonly fetch: typeof fetch;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly readFile: (path: string) => Promise<string>;
  readonly createSink: (path: string) => ObservationSink;
  readonly stdout: (line: string) => void;
  readonly stderr: (line: string) => void;
};

const isMissingFile = (error: unknown) => error instanceof Error && 'code' in error && error.code === 'ENOENT';

async function readConfig(path: string, readFile: CollectDeps['readFile']): Promise<ApiSourceConfig> {
  let text: string;
  try {
    text = await readFile(path);
  } catch (error) {
    throw new InvalidServerFolder(path, `could not be read: ${errorReason(error)}`, { cause: error });
  }
  try {
    return parseApiInput(ApiSourceConfigSchema, parse(text), path);
  } catch (error) {
    throw new InvalidServerFolder(path, error instanceof InvalidApiInput ? errorReason(error).replace(`${path}: `, '') : `not YAML: ${errorReason(error)}`, {
      cause: error,
    });
  }
}

async function readLog(path: string, readFile: CollectDeps['readFile']): Promise<Observation[]> {
  let text: string;
  try {
    text = await readFile(path);
  } catch (error) {
    if (isMissingFile(error)) return [];
    throw new InvalidServerFolder(path, `could not be read: ${errorReason(error)}`, { cause: error });
  }
  try {
    return parseObservationLog(text);
  } catch (error) {
    throw new InvalidServerFolder(path, errorReason(error), { cause: error });
  }
}

function probeKeysFrom(config: ApiSourceConfig, env: CollectDeps['env']): ReadonlyMap<string, string> {
  const names = [config.sandbox?.probeKeyEnv, config.production?.probeKeyEnv].flatMap((name) => (name === undefined ? [] : [name]));
  return new Map(names.flatMap((name) => {
    const value = env[name];
    return value === undefined || value === '' ? [] : [[name, value] as const];
  }));
}

type Paths = { readonly config: string; readonly log: string };

function pathsFrom({ server, config, log }: { readonly server?: string; readonly config?: string; readonly log?: string }): Paths | undefined {
  if (server !== undefined) {
    if (config !== undefined || log !== undefined) return undefined;
    const paths = serverFolderPaths(server);
    return { config: paths.sourceConfig, log: paths.observationLog };
  }
  return config === undefined || log === undefined ? undefined : { config, log };
}

export const collect = defineCommand({
  usage: USAGE,
  options: { server: { type: 'string' }, config: { type: 'string' }, log: { type: 'string' }, 'gateway-log': { type: 'string' } },
  run: async (values, deps: CollectDeps) => {
    const paths = pathsFrom(values);
    if (paths === undefined) {
      deps.stderr(USAGE);
      return EXIT.usage;
    }
    if (values.server === undefined) deps.stderr(DEPRECATED);

    const [config, observations] = await Promise.all([readConfig(paths.config, deps.readFile), readLog(paths.log, deps.readFile)]);
    const gatewayLog = values['gateway-log'];
    const summary = await runCollectors(config, {
      clock: deps.clock,
      fetch: deps.fetch,
      probeKeys: probeKeysFrom(config, deps.env),
      observations,
      collectors: phase0Collectors(gatewayLog === undefined ? {} : { readGatewayLog: () => deps.readFile(gatewayLog) }),
      sink: deps.createSink(paths.log),
    });
    deps.stdout(JSON.stringify(summary, null, 2));
    return summary.failed.length === 0 ? EXIT.ok : EXIT.failed;
  },
});
