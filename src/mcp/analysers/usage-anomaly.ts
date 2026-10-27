import type { AnalyserSettings } from '../adapt-settings.js';
import type { Analyser } from '../analyser.js';
import { canonicalJson } from '../canonical-json.js';
import type { Evidence, RuleFinding } from '../finding.js';
import { findingId } from '../finding-id.js';
import { USAGE_ANOMALY_PROMPT } from '../prompts/usage-anomaly.js';
import type { UsageEvent } from '../usage-event.js';

type Spike = { readonly hour: string; readonly calls: number };

export function createUsageAnomalyAnalyser(settings: AnalyserSettings<'usage-anomaly'>): Analyser {
  const { spikeFactor, minSpikeCalls } = settings;
  return {
    name: 'usage-anomaly',
    category: 'security',
    appliesTo: () => true,
    analyse: (ctx) =>
      Promise.resolve(
        [...callsPerHourByUser(ctx.events)].flatMap(([userId, perHour]) => {
          const baseline = median([...perHour.values()]);
          const spikes = [...perHour]
            .filter(([, calls]) => calls >= minSpikeCalls && calls >= spikeFactor * baseline)
            .map(([hour, calls]): Spike => ({ hour, calls }));
          return spikes.length === 0 ? [] : [toFinding(userId, spikes, baseline, settings)];
        }),
      ),
    modelStep: {
      prompt: USAGE_ANOMALY_PROMPT,
      targetKind: 'grant',
      input: (ctx) => ({ usage: canonicalJson(usageByUser(ctx.events)) }),
      targets: (_, signals) => new Set(signals.users.keys()),
    },
  };
}

const hourOf = (event: UsageEvent): string => event.ts.slice(0, 13);

function callsPerHourByUser(events: readonly UsageEvent[]): Map<string, Map<string, number>> {
  const byUser = new Map<string, Map<string, number>>();
  for (const event of [...events].sort((a, b) => compare(a.ts, b.ts))) {
    const perHour = byUser.get(event.userId) ?? new Map<string, number>();
    perHour.set(hourOf(event), (perHour.get(hourOf(event)) ?? 0) + 1);
    byUser.set(event.userId, perHour);
  }
  return new Map([...byUser].sort(([a], [b]) => compare(a, b)));
}

function usageByUser(events: readonly UsageEvent[]) {
  return [...callsPerHourByUser(events)].map(([userId, perHour]) => {
    const tools: Record<string, { calls: number; firstTs: string }> = {};
    for (const event of events.filter((e) => e.userId === userId)) {
      const seen = tools[event.tool];
      tools[event.tool] = { calls: (seen?.calls ?? 0) + 1, firstTs: seen === undefined || event.ts < seen.firstTs ? event.ts : seen.firstTs };
    }
    return { userId, callsPerHour: Object.fromEntries(perHour), tools };
  });
}

function toFinding(userId: string, spikes: readonly Spike[], baseline: number, { urgency, confidence }: AnalyserSettings<'usage-anomaly'>): RuleFinding {
  const target = { kind: 'grant', name: userId } as const;
  const peak = spikes.reduce((a, b) => (b.calls > a.calls ? b : a));
  return {
    id: findingId('usage-anomaly', target),
    analyser: 'usage-anomaly',
    category: 'security',
    urgency,
    confidence,
    target,
    title: `${userId} made ${peak.calls} calls in one hour, ${factor(peak.calls, baseline)}x its median`,
    evidence: spikes.map(
      ({ hour, calls }): Evidence => ({
        source: 'logs',
        ref: `${userId} ${hour}`,
        detail: `${calls} calls in the hour, ${factor(calls, baseline)}x the median of ${Number(baseline.toFixed(1))}`,
      }),
    ),
    suggestion: `Check whether ${userId}'s API key leaked, rotate it if so, and lower ${userId}'s rate limit.`,
    related: [],
  };
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

const factor = (calls: number, baseline: number): number => Math.round(calls / baseline);

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
