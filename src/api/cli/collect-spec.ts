import { parseArgs } from 'node:util';
import type { Clock } from '../../shared/index.js';
import { InvalidSpec } from '../invalid-spec.js';
import { loadSpec } from '../load-spec.js';
import type { ObservationSink } from '../observation-log.js';

const USAGE = 'Usage: self-maintaining-mcp collect-spec --spec <path> --ref <sha> --out <observations.jsonl>';

export type CollectSpecDeps = {
  readonly clock: Clock;
  readonly readFile: (path: string) => Promise<string>;
  readonly createSink: (path: string) => ObservationSink;
  readonly stderr: (line: string) => void;
};

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

type CollectSpecArgs = { readonly spec: string; readonly ref: string; readonly out: string };

function parseCollectSpecArgs(argv: readonly string[]): CollectSpecArgs | undefined {
  try {
    const { values } = parseArgs({
      args: [...argv],
      options: { spec: { type: 'string' }, ref: { type: 'string' }, out: { type: 'string' } },
      strict: true,
      allowPositionals: false,
    });
    const { spec, ref, out } = values;
    return spec && ref && out ? { spec, ref, out } : undefined;
  } catch {
    return undefined;
  }
}

export async function collectSpec(argv: readonly string[], deps: CollectSpecDeps): Promise<number> {
  const args = parseCollectSpecArgs(argv);
  if (args === undefined) {
    deps.stderr(USAGE);
    return 2;
  }

  let spec: string;
  try {
    spec = await deps.readFile(args.spec);
    await loadSpec(spec);
  } catch (error) {
    deps.stderr(error instanceof InvalidSpec ? `${args.spec}: ${error.reason}` : `${args.spec}: could not be read: ${messageOf(error)}`);
    return 1;
  }

  try {
    await deps.createSink(args.out).write({
      kind: 'spec',
      collector: 'spec-source',
      collectedAt: deps.clock().toISOString(),
      origin: 'ci',
      ref: args.ref,
      spec,
    });
  } catch (error) {
    deps.stderr(`${args.out}: could not be written: ${messageOf(error)}`);
    return 1;
  }
  return 0;
}
