import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import type { AdaptSettings, AnalyserSettings } from '../adapt-settings.js';
import type { Analyser } from '../analyser.js';
import { canonicalJson } from '../canonical-json.js';
import type { Evidence, RuleFinding } from '../finding.js';
import { findingId } from '../finding-id.js';

const COMPARED_FIELDS = ['title', 'description', 'inputSchema', 'outputSchema', 'annotations'] as const;

export function createRugPullAnalyser(
  { newToolUrgency, changedToolUrgency, confidence }: AnalyserSettings<'rug-pull'>,
  { quotedSpanChars }: AdaptSettings['report'],
): Analyser {
  const preview = (description: Tool['description']) => previewOf(description, quotedSpanChars);

  return {
    name: 'rug-pull',
    category: 'security',
    appliesTo: (ctx) => ctx.toolSnapshot !== undefined,
    analyse: (ctx) => {
      const snapshot = ctx.toolSnapshot;
      if (snapshot === undefined) return Promise.resolve([]);
      const approved = new Map(snapshot.tools.map((tool) => [tool.name, tool]));

      // Tools in the snapshot but no longer live are ignored: a removed tool can't be abused.
      const findings = ctx.tools.flatMap((tool): RuleFinding[] => {
        const before = approved.get(tool.name);
        const target = { kind: 'tool', name: tool.name } as const;
        const base = {
          id: findingId('rug-pull', target),
          analyser: 'rug-pull',
          category: 'security',
          confidence,
          target,
          related: [],
        } as const;
        if (before === undefined) {
          return [
            {
              ...base,
              urgency: newToolUrgency,
              title: `${tool.name} is not in the tool snapshot approved ${snapshot.approvedAt}`,
              evidence: [{ source: 'tools', ref: tool.name, detail: `not in snapshot approved ${snapshot.approvedAt}` }],
              suggestion: `Review ${tool.name}, then add it to the tool snapshot or remove it.`,
            },
          ];
        }
        const evidence = COMPARED_FIELDS.filter((field) => canonicalJson(before[field]) !== canonicalJson(tool[field])).map(
          (field): Evidence => ({
            source: 'tools',
            ref: `${tool.name}.${field}`,
            detail: field === 'description' ? `${preview(before.description)} → ${preview(tool.description)}` : 'changed since the snapshot',
          }),
        );
        if (evidence.length === 0) return [];
        return [
          {
            ...base,
            urgency: changedToolUrgency,
            title: `${tool.name} changed since the tool snapshot approved ${snapshot.approvedAt}`,
            evidence,
            suggestion: `Review the change to ${tool.name}, then re-approve the tool snapshot or roll the tool back.`,
          },
        ];
      });
      return Promise.resolve(findings);
    },
  };
}

// Descriptions can carry injected instructions: they are quoted as data on one line, never interpreted.
function previewOf(description: Tool['description'], maxChars: number): string {
  if (description === undefined) return '(none)';
  const oneLine = description.replace(/\s+/g, ' ').trim();
  return JSON.stringify(oneLine.length > maxChars ? `${oneLine.slice(0, maxChars)}…` : oneLine);
}
