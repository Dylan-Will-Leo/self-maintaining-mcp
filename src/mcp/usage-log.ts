import { InvalidAdaptInput, parseAdaptInput } from './invalid-adapt-input.js';
import { type UsageEvent, UsageEventSchema } from './usage-event.js';

export function parseUsageLog(text: string): UsageEvent[] {
  return text
    .split(/\r?\n/)
    .flatMap((line, index) => (line.trim() === '' ? [] : [parseLine(line, index + 1)]));
}

function parseLine(line: string, lineNumber: number): UsageEvent {
  const source = `usage log line ${lineNumber}`;
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch (error) {
    throw new InvalidAdaptInput(source, 'not valid JSON', { cause: error });
  }
  return parseAdaptInput(UsageEventSchema, json, source);
}
