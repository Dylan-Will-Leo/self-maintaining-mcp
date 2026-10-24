import type { Analyser } from '../analyser.js';
import { canonicalJson } from '../canonical-json.js';
import type { Evidence, RuleFinding } from '../finding.js';
import { findingId } from '../finding-id.js';
import { TOOL_CONFUSION_PROMPT } from '../prompts/tool-confusion.js';
import type { Signals } from '../signals.js';
import { calledTools, toolDefinitions } from './called-tools.js';
import { listPhrase } from './list-phrase.js';

export type ToolConfusionThresholds = {
  readonly minSessions?: number;
  readonly confusedRate?: number;
};

const HIGH_TOOL_ERROR_RATE = 0.5;

type Confusion = {
  readonly sessions: number;
  readonly confused: number;
  readonly retried: number;
  readonly replacedBy: ReadonlyMap<string, number>;
};

export function createToolConfusionAnalyser({ minSessions = 5, confusedRate = 0.1 }: ToolConfusionThresholds = {}): Analyser {
  return {
    name: 'tool-confusion',
    category: 'optimisation',
    appliesTo: () => true,
    analyse: (ctx, signals) => {
      const confusion = confusionByTool(signals);
      const findings = ctx.tools.flatMap((tool): RuleFinding[] => {
        const stats = confusion.get(tool.name);
        if (stats === undefined || stats.sessions < minSessions) return [];
        const rate = stats.confused / stats.sessions;
        if (rate <= confusedRate) return [];

        const replacements = [...stats.replacedBy].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1));
        const evidence: Evidence[] = [
          {
            source: 'logs',
            ref: tool.name,
            detail: `${stats.confused} of ${stats.sessions} sessions fail on ${tool.name} (${percent(rate)}, threshold ${percent(confusedRate)})`,
          },
          ...(stats.retried > 0
            ? [{ source: 'logs', ref: tool.name, detail: `${stats.retried} sessions retry with changed arguments after an error` } as const]
            : []),
          ...replacements.map(
            ([replacement, count]): Evidence => ({ source: 'logs', ref: tool.name, detail: `${count} sessions switch to ${replacement} after an error` }),
          ),
        ];
        const toolStats = signals.tools.get(tool.name);
        const toolErrorRate = (toolStats?.errorsByCode['tool_error'] ?? 0) / (toolStats?.calls ?? 1);
        const target = { kind: 'tool', name: tool.name } as const;
        return [
          {
            id: findingId('tool-confusion', target),
            analyser: 'tool-confusion',
            category: 'optimisation',
            urgency: toolErrorRate > HIGH_TOOL_ERROR_RATE ? 'high' : 'medium',
            confidence: 0.8,
            target,
            title: `Agents get ${tool.name} wrong in ${stats.confused} of ${stats.sessions} sessions`,
            evidence,
            suggestion:
              replacements.length === 0
                ? `Clarify the ${tool.name} parameter names and descriptions agents get wrong.`
                : `Clarify the ${tool.name} parameter names and descriptions agents get wrong, and say when to use ${tool.name} instead of ${listPhrase(replacements.map(([name]) => name))}.`,
            related: [],
          },
        ];
      });
      return Promise.resolve(findings);
    },
    modelStep: {
      prompt: TOOL_CONFUSION_PROMPT,
      targetKind: 'tool',
      input: (ctx, signals) => {
        const confusion = confusionByTool(signals);
        const usage = Object.fromEntries(
          calledTools(ctx, signals).map((tool) => {
            const stats = confusion.get(tool.name);
            return [
              tool.name,
              {
                calls: signals.tools.get(tool.name)?.calls ?? 0,
                toolErrors: signals.tools.get(tool.name)?.errorsByCode['tool_error'] ?? 0,
                sessions: stats?.sessions ?? 0,
                confusedSessions: stats?.confused ?? 0,
                retriedSessions: stats?.retried ?? 0,
                replacedBy: Object.fromEntries(stats?.replacedBy ?? []),
              },
            ];
          }),
        );
        return { tools: toolDefinitions(calledTools(ctx, signals)), usage: canonicalJson({ tools: usage }) };
      },
      targets: (ctx, signals) => new Set(calledTools(ctx, signals).map((tool) => tool.name)),
    },
  };
}

// Only tool_error counts: timeouts and protocol errors are tool-performance, unknown tools are missing-tools.
function confusionByTool(signals: Signals): Map<string, Confusion> {
  const byTool = new Map<string, { sessions: number; confused: number; retried: number; replacedBy: Map<string, number> }>();
  for (const events of signals.sessions.values()) {
    const retried = new Set<string>();
    const replacedBy = new Map<string, Set<string>>();
    events.forEach((event, i) => {
      const next = events[i + 1];
      if (event.errorCode !== 'tool_error' || next === undefined) return;
      if (next.tool !== event.tool) replacedBy.set(event.tool, (replacedBy.get(event.tool) ?? new Set()).add(next.tool));
      else if (next.argsHash !== event.argsHash) retried.add(event.tool);
    });
    for (const tool of new Set(events.map((e) => e.tool))) {
      const stats = byTool.get(tool) ?? { sessions: 0, confused: 0, retried: 0, replacedBy: new Map<string, number>() };
      const replacements = replacedBy.get(tool) ?? new Set<string>();
      stats.sessions += 1;
      if (retried.has(tool) || replacements.size > 0) stats.confused += 1;
      if (retried.has(tool)) stats.retried += 1;
      for (const replacement of replacements) stats.replacedBy.set(replacement, (stats.replacedBy.get(replacement) ?? 0) + 1);
      byTool.set(tool, stats);
    }
  }
  return byTool;
}

const percent = (rate: number): string => `${Number((rate * 100).toFixed(1))}%`;
