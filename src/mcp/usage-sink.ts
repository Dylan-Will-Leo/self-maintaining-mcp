import { appendFile } from 'node:fs/promises';
import type { UsageEvent } from './usage-event.js';

export type UsageSink = { readonly write: (event: UsageEvent) => Promise<void> };

export type MemorySink = UsageSink & { readonly events: readonly UsageEvent[] };

export function createMemorySink(): MemorySink {
  const events: UsageEvent[] = [];
  return {
    events,
    write: (event) => {
      events.push(event);
      return Promise.resolve();
    },
  };
}

export function createJsonlSink(path: string): UsageSink {
  return { write: (event) => appendFile(path, `${JSON.stringify(event)}\n`, 'utf8') };
}
