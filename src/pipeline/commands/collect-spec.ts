import { InvalidSpec, loadSpec, type ObservationSink } from '../../api/index.js';
import { type Clock, errorReason } from '../../shared/index.js';
import { defineCommand, EXIT } from '../command.js';

export type CollectSpecDeps = {
  readonly clock: Clock;
  readonly readFile: (path: string) => Promise<string>;
  readonly createSink: (path: string) => ObservationSink;
  readonly stderr: (line: string) => void;
};

// No --server: it runs in the company's CI, which has no server folder.
export const collectSpec = defineCommand({
  summary: "Record one spec observation, from the company's CI",
  cliOnly: true,
  usage: 'Usage: self-maintaining-mcp collect-spec --spec <path> --ref <sha> --out <observations.jsonl>',
  options: { spec: { type: 'string' }, ref: { type: 'string' }, out: { type: 'string' } },
  required: ['spec', 'ref', 'out'],
  run: async ({ spec: specPath, ref, out }, deps: CollectSpecDeps) => {
    let spec: string;
    try {
      spec = await deps.readFile(specPath);
      await loadSpec(spec);
    } catch (error) {
      deps.stderr(error instanceof InvalidSpec ? `${specPath}: ${error.reason}` : `${specPath}: could not be read: ${errorReason(error)}`);
      return EXIT.failed;
    }

    try {
      await deps.createSink(out).write({ kind: 'spec', collector: 'spec-source', collectedAt: deps.clock().toISOString(), origin: 'ci', ref, spec });
    } catch (error) {
      deps.stderr(`${out}: could not be written: ${errorReason(error)}`);
      return EXIT.failed;
    }
    return EXIT.ok;
  },
});
