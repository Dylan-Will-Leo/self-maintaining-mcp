import { type AdaptContext, InvalidAdaptInput, parseUsageLog, type UsageEvent } from '../mcp/index.js';
import type { CommandDeps } from './command.js';
import { readRequired } from './folder-files.js';
import { InvalidServerFolder } from './invalid-server-folder.js';

export async function readUsageLog(path: string, readFile: CommandDeps['readFile']): Promise<UsageEvent[]> {
  const text = await readRequired(path, readFile);
  try {
    return parseUsageLog(text);
  } catch (error) {
    if (!(error instanceof InvalidAdaptInput)) throw error;
    throw new InvalidServerFolder(path, error.message, { cause: error });
  }
}

// from inclusive, to exclusive, so back-to-back windows never count an event twice.
export const eventsInWindow = (events: readonly UsageEvent[], { from, to }: AdaptContext['window']): UsageEvent[] =>
  events.filter((event) => {
    const ts = Date.parse(event.ts);
    return ts >= Date.parse(from) && ts < Date.parse(to);
  });
