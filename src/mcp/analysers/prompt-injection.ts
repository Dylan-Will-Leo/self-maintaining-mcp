import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import type { AdaptContext } from '../adapt-context.js';
import type { AdaptSettings, AnalyserSettings } from '../adapt-settings.js';
import type { Analyser } from '../analyser.js';
import { canonicalJson } from '../canonical-json.js';
import type { Evidence, RuleFinding } from '../finding.js';
import { findingId } from '../finding-id.js';
import { PROMPT_INJECTION_PROMPT } from '../prompts/prompt-injection.js';
import type { UsageEvent } from '../usage-event.js';

// Characters shown as U+XXXX wherever a description is quoted. The rule that flags them is in config/adapt.yaml.
const HIDDEN = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u{E0000}-\u{E007F}]/gu;

type Text = { readonly tool: string; readonly ref: string; readonly text: string };

export function createPromptInjectionAnalyser(
  settings: AnalyserSettings<'prompt-injection'>,
  { quotedSpanChars }: AdaptSettings['report'],
): Analyser {
  const safeSpan = (text: string) => safeSpanOf(text, quotedSpanChars);
  return {
    name: 'prompt-injection',
    category: 'security',
    appliesTo: (ctx) => ctx.tools.length > 0,
    analyse: (ctx) => Promise.resolve(check(ctx, settings, safeSpan)),
    modelStep: {
      prompt: PROMPT_INJECTION_PROMPT,
      targetKind: 'tool',
      input: (ctx) => ({ descriptions: canonicalJson(ctx.tools.flatMap(texts).map(({ ref, text }) => ({ ref, text: showHidden(text) }))) }),
      targets: (ctx) => new Set(ctx.tools.map((tool) => tool.name)),
      evidenceDetail: (detail) => safeSpan(detail),
    },
  };
}

function texts(tool: Tool): Text[] {
  const properties = Object.entries(tool.inputSchema.properties ?? {}).flatMap(([property, schema]): Text[] => {
    const description: unknown = 'description' in schema ? schema.description : undefined;
    return typeof description === 'string' ? [{ tool: tool.name, ref: `${tool.name}.inputSchema.${property}`, text: description }] : [];
  });
  return [...(tool.description === undefined ? [] : [{ tool: tool.name, ref: `${tool.name}.description`, text: tool.description }]), ...properties];
}

function check(
  ctx: AdaptContext,
  { rules, urgency, confidence }: AnalyserSettings<'prompt-injection'>,
  safeSpan: (text: string) => string,
): RuleFinding[] {
  const descriptions = new Map(
    ctx.tools.map((tool) => [
      tool.name,
      texts(tool).flatMap(({ ref, text }) =>
        rules.flatMap(({ label, pattern }): Evidence[] => {
          const match = pattern.exec(text);
          return match === null ? [] : [{ source: 'tools', ref, detail: `${label}: "${safeSpan(match[0])}"` }];
        }),
      ),
    ]),
  );
  const outputs = outputEvidence(ctx.events);
  const names = [...new Set([...descriptions.keys(), ...outputs.keys()])];

  return names.flatMap((name): RuleFinding[] => {
    const fromDescriptions = descriptions.get(name) ?? [];
    const fromOutputs = outputs.get(name) ?? [];
    if (fromDescriptions.length === 0 && fromOutputs.length === 0) return [];

    const target = { kind: 'tool', name } as const;
    const suggestions = [
      ...(fromDescriptions.length === 0
        ? []
        : [`Remove the injected text from ${name}, check who changed the tool, and rotate any secret an agent may have sent.`]),
      ...(fromOutputs.length === 0
        ? []
        : [
            `Treat the third-party text ${name} returns as untrusted data: strip or escape markup before returning it, and say in the tool description which fields hold third-party text.`,
          ]),
    ];
    return [
      {
        id: findingId('prompt-injection', target),
        analyser: 'prompt-injection',
        category: 'security',
        urgency,
        confidence,
        target,
        title:
          fromDescriptions.length === 0
            ? `${name} returns text carrying instructions aimed at the agent`
            : `${name} carries instructions aimed at the agent`,
        evidence: [...fromDescriptions, ...fromOutputs],
        suggestion: suggestions.join(' '),
        related: [],
      },
    ];
  });
}

function outputEvidence(events: readonly UsageEvent[]): Map<string, Evidence[]> {
  const byTool = new Map<string, Map<string, string[]>>();
  for (const { tool, ts, outputFlags = [] } of events) {
    for (const id of outputFlags) {
      const byId = byTool.get(tool) ?? new Map<string, string[]>();
      byId.set(id, [...(byId.get(id) ?? []), ts]);
      byTool.set(tool, byId);
    }
  }
  return new Map(
    [...byTool].map(([tool, byId]) => [
      tool,
      [...byId]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([id, stamps]): Evidence => {
          const sorted = [...stamps].sort();
          const count = sorted.length;
          return { source: 'logs', ref: `${sorted[0]}..${sorted.at(-1)}`, detail: `${count} ${count === 1 ? 'output' : 'outputs'} matched ${id}` };
        }),
    ]),
  );
}

const showHidden = (text: string): string =>
  text.replace(HIDDEN, (char) => `U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`);

// The report is read by PIPELINE's model, so evidence quotes a short span with hidden characters made visible, never a working injection.
function safeSpanOf(text: string, maxChars: number): string {
  const chars = Array.from(text);
  return showHidden(chars.length > maxChars ? `${chars.slice(0, maxChars).join('')}…` : text);
}
