import type { Analyser } from '../analyser.js';
import { canonicalJson } from '../canonical-json.js';
import type { Evidence, RuleFinding } from '../finding.js';
import { findingId } from '../finding-id.js';
import { OVERUSED_TOOLS_PROMPT } from '../prompts/overused-tools.js';
import type { Signals } from '../signals.js';
import { calledTools, toolDefinitions } from './called-tools.js';

export type OverusedToolsThresholds = {
  readonly minCalls?: number;
  readonly share?: number;
  readonly repeatRate?: number;
};

export function createOverusedToolsAnalyser({ minCalls = 50, share = 0.75, repeatRate = 0.2 }: OverusedToolsThresholds = {}): Analyser {
  return {
    name: 'overused-tools',
    category: 'optimisation',
    appliesTo: () => true,
    analyse: (ctx, signals) => {
      const totalCalls = ctx.events.length;
      if (totalCalls < minCalls) return Promise.resolve([]);
      const repeats = repeatedCalls(signals);

      const findings = ctx.tools.flatMap((tool): RuleFinding[] => {
        const calls = signals.tools.get(tool.name)?.calls ?? 0;
        if (calls === 0) return [];
        const toolShare = calls / totalCalls;
        const toolRepeats = repeats.get(tool.name) ?? 0;
        const toolRepeatRate = toolRepeats / calls;
        const isDominant = toolShare > share;
        const isRepeated = toolRepeatRate > repeatRate;
        if (!isDominant && !isRepeated) return [];

        const evidence: Evidence[] = [];
        if (isDominant) {
          evidence.push({ source: 'logs', ref: tool.name, detail: `${percent(toolShare)} of ${totalCalls} calls (threshold ${percent(share)})` });
        }
        if (isRepeated) {
          evidence.push({
            source: 'logs',
            ref: tool.name,
            detail: `${toolRepeats} of ${calls} calls repeat arguments already sent in the same session (${percent(toolRepeatRate)}, threshold ${percent(repeatRate)})`,
          });
        }
        const target = { kind: 'tool', name: tool.name } as const;
        return [
          {
            id: findingId('overused-tools', target),
            analyser: 'overused-tools',
            category: 'optimisation',
            urgency: 'medium',
            confidence: 0.8,
            target,
            title: `${tool.name} ${[
              ...(isDominant ? [`takes ${percent(toolShare)} of calls`] : []),
              ...(isRepeated ? ['repeats arguments within sessions'] : []),
            ].join(' and ')}`,
            evidence,
            suggestion: isRepeated
              ? `Cache ${tool.name} results per session, so agents stop fetching the same answer again.`
              : `Batch ${tool.name} lookups or page its results, so agents need fewer calls.`,
            related: [],
          },
        ];
      });
      return Promise.resolve(findings);
    },
    modelStep: {
      prompt: OVERUSED_TOOLS_PROMPT,
      targetKind: 'tool',
      input: (ctx, signals) => {
        const repeats = repeatedCalls(signals);
        const totalCalls = ctx.events.length;
        const usage = Object.fromEntries(
          calledTools(ctx, signals).map((tool) => {
            const calls = signals.tools.get(tool.name)?.calls ?? 0;
            const toolRepeats = repeats.get(tool.name) ?? 0;
            return [tool.name, { calls, share: calls / totalCalls, repeats: toolRepeats, repeatRate: toolRepeats / calls }];
          }),
        );
        return { tools: toolDefinitions(calledTools(ctx, signals)), usage: canonicalJson({ totalCalls, tools: usage }) };
      },
      targets: (ctx, signals) => new Set(calledTools(ctx, signals).map((tool) => tool.name)),
    },
  };
}

function repeatedCalls(signals: Signals): Map<string, number> {
  const repeats = new Map<string, number>();
  for (const events of signals.sessions.values()) {
    const seen = new Set<string>();
    for (const { tool, argsHash } of events) {
      const call = `${tool}\u0000${argsHash}`;
      if (seen.has(call)) repeats.set(tool, (repeats.get(tool) ?? 0) + 1);
      seen.add(call);
    }
  }
  return repeats;
}

const percent = (rate: number): string => `${Number((rate * 100).toFixed(1))}%`;
