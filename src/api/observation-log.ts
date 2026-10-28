import { appendFile } from 'node:fs/promises';
import { InvalidApiInput, parseApiInput } from './invalid-api-input.js';
import { type Observation, ObservationSchema } from './observation.js';

export type ObservationSink = { readonly write: (observation: Observation) => Promise<void> };

export type MemoryObservationSink = ObservationSink & { readonly observations: readonly Observation[] };

export function parseObservationLog(text: string): Observation[] {
  return text
    .split(/\r?\n/)
    .flatMap((line, index) => (line.trim() === '' ? [] : [parseLine(line, index + 1)]));
}

function parseLine(line: string, lineNumber: number): Observation {
  const source = `observation log line ${lineNumber}`;
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch (error) {
    throw new InvalidApiInput(source, 'not valid JSON', { cause: error });
  }
  return parseApiInput(ObservationSchema, json, source);
}

export function createMemoryObservationSink(): MemoryObservationSink {
  const observations: Observation[] = [];
  return {
    observations,
    write: (observation) => {
      observations.push(observation);
      return Promise.resolve();
    },
  };
}

export function createJsonlObservationSink(path: string): ObservationSink {
  return { write: (observation) => appendFile(path, `${JSON.stringify(observation)}\n`, 'utf8') };
}
