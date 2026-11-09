import { parseArgs } from 'node:util';
import { parse } from 'yaml';
import type { Clock } from '../../shared/index.js';
import { phase0Collectors } from '../collectors/index.js';
import { InvalidApiInput, parseApiInput } from '../invalid-api-input.js';
import type { Observation } from '../observation.js';
import { type ObservationSink, parseObservationLog } from '../observation-log.js';
import { runCollectors } from '../run-collectors.js';
import { type ApiSourceConfig, ApiSourceConfigSchema } from '../source-config.js';

const USAGE = 'Usage: self-maintaining-mcp collect --config <api.yaml> --log <observations.jsonl> [--gateway-log <access.jsonl>]';

export type CollectDeps = {
  readonly clock: Clock;
  readonly fetch: typeof fetch;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly readFile: (path: string) => Promise<string>;
  readonly createSink: (path: string) => ObservationSink;
  readonly stdout: (line: string) => void;
  readonly stderr: (line: string) => void;
};

type CollectArgs = { readonly config: string; readonly log: string; readonly gatewayLog?: string };

class CollectError extends Error {}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const isMissingFile = (error: unknown) => error instanceof Error && 'code' in error && error.code === 'ENOENT';

function parseCollectArgs(argv: readonly string[]): CollectArgs | undefined {
  try {
    const { values } = parseArgs({
      args: [...argv],
      options: { config: { type: 'string' }, log: { type: 'string' }, 'gateway-log': { type: 'string' } },
      strict: true,
      allowPositionals: false,
    });
    const { config, log } = values;
    const gatewayLog = values['gateway-log'];
    if (!config || !log || gatewayLog === '') return undefined;
    return { config, log, ...(gatewayLog === undefined ? {} : { gatewayLog }) };
  } catch {
    return undefined;
  }
}

async function readConfig(path: string, readFile: CollectDeps['readFile']): Promise<ApiSourceConfig> {
  let text: string;
  try {
    text = await readFile(path);
  } catch (error) {
    throw new CollectError(`${path}: could not be read: ${messageOf(error)}`, { cause: error });
  }
  try {
    return parseApiInput(ApiSourceConfigSchema, parse(text), path);
  } catch (error) {
    throw new CollectError(error instanceof InvalidApiInput ? error.message : `${path}: not YAML: ${messageOf(error)}`, { cause: error });
  }
}

async function readLog(path: string, readFile: CollectDeps['readFile']): Promise<Observation[]> {
  let text: string;
  try {
    text = await readFile(path);
  } catch (error) {
    if (isMissingFile(error)) return [];
    throw new CollectError(`${path}: could not be read: ${messageOf(error)}`, { cause: error });
  }
  try {
    return parseObservationLog(text);
  } catch (error) {
    throw new CollectError(`${path}: ${messageOf(error)}`, { cause: error });
  }
}

function probeKeysFrom(config: ApiSourceConfig, env: CollectDeps['env']): ReadonlyMap<string, string> {
  const names = [config.sandbox?.probeKeyEnv, config.production?.probeKeyEnv].flatMap((name) => (name === undefined ? [] : [name]));
  return new Map(names.flatMap((name) => {
    const value = env[name];
    return value === undefined || value === '' ? [] : [[name, value] as const];
  }));
}

export async function collect(argv: readonly string[], deps: CollectDeps): Promise<number> {
  const args = parseCollectArgs(argv);
  if (args === undefined) {
    deps.stderr(USAGE);
    return 2;
  }
  let config: ApiSourceConfig;
  let observations: Observation[];
  try {
    [config, observations] = await Promise.all([readConfig(args.config, deps.readFile), readLog(args.log, deps.readFile)]);
  } catch (error) {
    if (!(error instanceof CollectError)) throw error;
    deps.stderr(error.message);
    return 1;
  }

  const { gatewayLog } = args;
  const summary = await runCollectors(config, {
    clock: deps.clock,
    fetch: deps.fetch,
    probeKeys: probeKeysFrom(config, deps.env),
    observations,
    collectors: phase0Collectors(gatewayLog === undefined ? {} : { readGatewayLog: () => deps.readFile(gatewayLog) }),
    sink: deps.createSink(args.log),
  });
  deps.stdout(JSON.stringify(summary, null, 2));
  return summary.failed.length === 0 ? 0 : 1;
}
