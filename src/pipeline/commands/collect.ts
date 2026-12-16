import { basename, resolve } from 'node:path';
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
import { renderCollectSummary } from '../ui/collect-summary.js';
import { printResult, type TerminalDeps } from '../ui/terminal.js';

const USAGE = 'Usage: self-maintaining-mcp collect --server <dir> [--gateway-log <access.jsonl>]';

export type CollectDeps = TerminalDeps & {
  readonly clock: Clock;
  readonly fetch: typeof fetch;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly readFile: (path: string) => Promise<string>;
  readonly createSink: (path: string) => ObservationSink;
  readonly stdout: (line: string) => void;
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

export const collect = defineCommand({
  summary: 'Collect observations of the API: spec, probes and gateway logs',
  usage: USAGE,
  options: { server: { type: 'string' }, 'gateway-log': { type: 'string' } },
  required: ['server'],
  run: async ({ server, 'gateway-log': gatewayLog, json }, deps: CollectDeps) => {
    const paths = serverFolderPaths(server);
    const [config, observations] = await Promise.all([readConfig(paths.sourceConfig, deps.readFile), readLog(paths.observationLog, deps.readFile)]);
    const summary = await runCollectors(config, {
      clock: deps.clock,
      fetch: deps.fetch,
      probeKeys: probeKeysFrom(config, deps.env),
      observations,
      collectors: phase0Collectors(gatewayLog === undefined ? {} : { readGatewayLog: () => deps.readFile(gatewayLog) }),
      sink: deps.createSink(paths.observationLog),
    });
    printResult(deps, json, {
      jsonLine: JSON.stringify(summary, null, 2),
      render: (options) => renderCollectSummary(summary, { server: basename(resolve(server)) }, options),
    });
    return summary.failed.length === 0 ? EXIT.ok : EXIT.failed;
  },
});
