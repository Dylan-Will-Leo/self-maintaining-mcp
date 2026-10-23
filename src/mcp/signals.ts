import type { UsageEvent } from './usage-event.js';

export type ToolStats = {
  readonly calls: number;
  readonly okCalls: number;
  readonly deniedCalls: number;
  readonly errorsByCode: Readonly<Record<string, number>>;
  readonly users: readonly string[];
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly maxMs: number;
  readonly p95OutputBytes: number;
};

export type UserStats = {
  readonly calls: number;
  readonly tools: readonly string[];
  readonly firstTs: string;
  readonly lastTs: string;
};

export type Signals = {
  readonly tools: ReadonlyMap<string, ToolStats>;
  readonly users: ReadonlyMap<string, UserStats>;
  readonly sessions: ReadonlyMap<string, readonly UsageEvent[]>;
};

export function computeSignals(events: readonly UsageEvent[]): Signals {
  return {
    tools: mapGroups(groupBy(events, (e) => e.tool), toolStats),
    users: mapGroups(groupBy(events, (e) => e.userId), userStats),
    sessions: mapGroups(groupBy(events, (e) => e.sessionId), byTs),
  };
}

function toolStats(events: readonly UsageEvent[]): ToolStats {
  const errorsByCode: Record<string, number> = {};
  for (const { errorCode } of events) {
    if (errorCode !== undefined) errorsByCode[errorCode] = (errorsByCode[errorCode] ?? 0) + 1;
  }
  // Denied and unknown-tool calls never reached a tool, so their durations and output sizes say nothing about it.
  const reached = events.filter((e) => e.outcome !== 'denied' && e.errorCode !== 'unknown_tool');
  const durations = sortedNumbers(reached.map((e) => e.durationMs));
  return {
    calls: events.length,
    okCalls: events.filter((e) => e.outcome === 'ok').length,
    deniedCalls: events.filter((e) => e.outcome === 'denied').length,
    errorsByCode,
    users: distinctSorted(events.map((e) => e.userId)),
    p50Ms: nearestRank(durations, 50),
    p95Ms: nearestRank(durations, 95),
    maxMs: durations.at(-1) ?? 0,
    p95OutputBytes: nearestRank(sortedNumbers(reached.map((e) => e.outputBytes)), 95),
  };
}

function userStats(events: readonly UsageEvent[]): UserStats {
  const timestamps = events.map((e) => e.ts).sort();
  return {
    calls: events.length,
    tools: distinctSorted(events.map((e) => e.tool)),
    firstTs: timestamps[0] ?? '',
    lastTs: timestamps.at(-1) ?? '',
  };
}

// Array sort is stable, so events with the same ts keep their log order.
const byTs = (events: readonly UsageEvent[]): UsageEvent[] =>
  [...events].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));

const sortedNumbers = (values: readonly number[]): number[] => [...values].sort((a, b) => a - b);

function nearestRank(sorted: readonly number[], percentile: number): number {
  return sorted[Math.ceil((percentile / 100) * sorted.length) - 1] ?? 0;
}

const distinctSorted = (values: readonly string[]): string[] => [...new Set(values)].sort();

function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const group = groups.get(k);
    if (group === undefined) groups.set(k, [item]);
    else group.push(item);
  }
  return groups;
}

const mapGroups = <T, R>(groups: Map<string, T[]>, f: (items: readonly T[]) => R): Map<string, R> =>
  new Map([...groups].map(([k, items]) => [k, f(items)]));
