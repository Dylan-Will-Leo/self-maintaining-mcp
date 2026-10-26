import type { AnalyserSettings } from '../adapt-settings.js';
import type { Analyser } from '../analyser.js';
import { canonicalJson } from '../canonical-json.js';
import type { RuleFinding } from '../finding.js';
import { findingId } from '../finding-id.js';
import { CHAINING_PATTERNS_PROMPT } from '../prompts/chaining-patterns.js';
import type { Signals } from '../signals.js';
import { listPhrase } from './list-phrase.js';

const CHAIN_LENGTH = 3;
const SEPARATOR = ' → ';

type ChainCount = { readonly tools: readonly string[]; readonly sessions: number; readonly meanStart: number };

export function createChainingPatternsAnalyser(settings: AnalyserSettings<'chaining-patterns'>): Analyser {
  const { chainRate, minSessions, minModelSessions } = settings;
  const modelChains = (signals: Signals): ChainCount[] => chainCounts(signals).filter(({ sessions }) => sessions >= minModelSessions);
  return {
    name: 'chaining-patterns',
    category: 'optimisation',
    appliesTo: () => true,
    analyse: (_, signals) => {
      const totalSessions = signals.sessions.size;
      const findings = mostCommonPerToolSet(chainCounts(signals).filter(({ tools }) => new Set(tools).size === CHAIN_LENGTH))
        .filter(({ sessions }) => sessions >= minSessions && sessions / totalSessions >= chainRate)
        .map((chain) => toFinding(chain, totalSessions, settings));
      return Promise.resolve(findings);
    },
    modelStep: {
      prompt: CHAINING_PATTERNS_PROMPT,
      targetKind: 'server',
      input: (ctx, signals) => {
        const chains = modelChains(signals);
        const chainTools = new Set(chains.flatMap(({ tools }) => tools));
        return {
          chains: canonicalJson({
            totalSessions: signals.sessions.size,
            chains: chains.map(({ tools, sessions }) => ({ chain: tools.join(SEPARATOR), sessions })),
          }),
          tools: canonicalJson(
            ctx.tools.filter((tool) => chainTools.has(tool.name)).map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
          ),
        };
      },
      targets: (_, signals) => new Set(modelChains(signals).map(({ tools }) => tools.join(SEPARATOR))),
    },
  };
}

// Most common first. A tie goes to the chain that starts earlier in its sessions, so a chain beats its rotations.
function chainCounts(signals: Signals): ChainCount[] {
  const counts = new Map<string, { sessions: number; startSum: number }>();
  for (const events of signals.sessions.values()) {
    const firstStart = new Map<string, number>();
    events.slice(0, Math.max(0, events.length - CHAIN_LENGTH + 1)).forEach((_, i) => {
      const chain = events
        .slice(i, i + CHAIN_LENGTH)
        .map((e) => e.tool)
        .join(SEPARATOR);
      if (!firstStart.has(chain)) firstStart.set(chain, i);
    });
    for (const [chain, start] of firstStart) {
      const count = counts.get(chain) ?? { sessions: 0, startSum: 0 };
      counts.set(chain, { sessions: count.sessions + 1, startSum: count.startSum + start });
    }
  }
  return [...counts]
    .map(([chain, { sessions, startSum }]) => ({ tools: chain.split(SEPARATOR), sessions, meanStart: startSum / sessions }))
    .sort((a, b) => b.sessions - a.sessions || a.meanStart - b.meanStart || compare(a.tools.join(SEPARATOR), b.tools.join(SEPARATOR)));
}

// Input is sorted most common first, so the first chain seen for a set of tools is the one kept.
function mostCommonPerToolSet(chains: readonly ChainCount[]): ChainCount[] {
  const seen = new Set<string>();
  return chains.filter(({ tools }) => {
    const toolSet = [...tools].sort().join(',');
    if (seen.has(toolSet)) return false;
    seen.add(toolSet);
    return true;
  });
}

function toFinding({ tools, sessions }: ChainCount, totalSessions: number, { chainRate, urgency, confidence }: AnalyserSettings<'chaining-patterns'>): RuleFinding {
  const name = tools.join(SEPARATOR);
  const target = { kind: 'server', name } as const;
  return {
    id: findingId('chaining-patterns', target),
    analyser: 'chaining-patterns',
    category: 'optimisation',
    urgency,
    confidence,
    target,
    title: `${name} runs in ${sessions} of ${totalSessions} sessions`,
    evidence: [
      { source: 'logs', ref: name, detail: `${sessions} of ${totalSessions} sessions (${percent(sessions / totalSessions)}, threshold ${percent(chainRate)})` },
    ],
    suggestion: `Add one task-shaped tool that does ${listPhrase(tools)} in one call. Keep the three tools for other uses.`,
    related: [],
  };
}

const percent = (rate: number): string => `${Number((rate * 100).toFixed(1))}%`;

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
