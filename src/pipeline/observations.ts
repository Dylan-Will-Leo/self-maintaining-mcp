import { InvalidApiInput, type Observation, parseObservationLog, type SpecObservation } from '../api/index.js';
import type { CommandDeps } from './command.js';
import { readRequired } from './folder-files.js';
import { InvalidServerFolder } from './invalid-server-folder.js';

export async function readObservations(path: string, readFile: CommandDeps['readFile']): Promise<Observation[]> {
  const text = await readRequired(path, readFile);
  try {
    return parseObservationLog(text);
  } catch (error) {
    if (!(error instanceof InvalidApiInput)) throw error;
    throw new InvalidServerFolder(path, error.message, { cause: error });
  }
}

// By collectedAt, not log order: collect and collect-spec can append in either order.
export function newestSpecObservation(observations: readonly Observation[], logPath: string): SpecObservation {
  const newest = observations
    .filter((o): o is SpecObservation => o.kind === 'spec')
    .reduce<SpecObservation | undefined>((best, o) => (best === undefined || Date.parse(o.collectedAt) > Date.parse(best.collectedAt) ? o : best), undefined);
  if (newest === undefined) throw new InvalidServerFolder(logPath, 'no spec observation: run collect or collect-spec first');
  return newest;
}
