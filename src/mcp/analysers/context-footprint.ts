import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import type { Analyser } from '../analyser.js';
import { canonicalJson } from '../canonical-json.js';
import type { Evidence, RuleFinding } from '../finding.js';
import { findingId } from '../finding-id.js';

export type ContextFootprintThresholds = {
  readonly maxToolBytes?: number;
  readonly maxToolListBytes?: number;
  readonly maxOutputBytes?: number;
  readonly minCalls?: number;
};

export function createContextFootprintAnalyser({
  maxToolBytes = 2000,
  maxToolListBytes = 8000,
  maxOutputBytes = 10000,
  minCalls = 20,
}: ContextFootprintThresholds = {}): Analyser {
  return {
    name: 'context-footprint',
    category: 'optimisation',
    appliesTo: (ctx) => ctx.tools.length > 0,
    analyse: (ctx, signals) => {
      const toolFindings = ctx.tools.flatMap((tool): RuleFinding[] => {
        const definitionBytes = byteSize(definition(tool));
        const stats = signals.tools.get(tool.name);
        const isLargeDefinition = definitionBytes > maxToolBytes;
        const isLargeOutput = stats !== undefined && stats.calls >= minCalls && stats.p95OutputBytes > maxOutputBytes;
        if (!isLargeDefinition && !isLargeOutput) return [];

        const evidence: Evidence[] = [];
        if (isLargeDefinition) {
          evidence.push({ source: 'tools', ref: tool.name, detail: `${tool.name} definition is ${definitionBytes} bytes (threshold ${maxToolBytes})` });
        }
        if (isLargeOutput) {
          evidence.push({
            source: 'logs',
            ref: tool.name,
            detail: `p95 output ${stats.p95OutputBytes} bytes over ${stats.calls} calls (threshold ${maxOutputBytes})`,
          });
        }
        return [
          finding({ kind: 'tool', name: tool.name }, `${tool.name} takes too much of an agent context`, evidence, [
            ...(isLargeDefinition ? [`Trim the ${tool.name} description to what an agent needs to pick and call it.`] : []),
            ...(isLargeOutput ? [`Page or trim ${tool.name} results, so each call returns less.`] : []),
          ]),
        ];
      });

      const listBytes = byteSize(ctx.tools.map(definition));
      const listFindings =
        listBytes > maxToolListBytes
          ? [
              finding(
                { kind: 'server', name: ctx.config.name },
                `The ${ctx.config.name} tool list takes too much of an agent context`,
                [{ source: 'tools', ref: 'tools/list', detail: `${ctx.tools.length} tools, ${listBytes} bytes (threshold ${maxToolListBytes})` }],
                ['Trim tool descriptions, or merge or remove tools agents rarely need.'],
              ),
            ]
          : [];
      return Promise.resolve([...toolFindings, ...listFindings]);
    },
  };
}

function finding(target: RuleFinding['target'], title: string, evidence: readonly Evidence[], suggestions: readonly string[]): RuleFinding {
  return {
    id: findingId('context-footprint', target),
    analyser: 'context-footprint',
    category: 'optimisation',
    urgency: 'medium',
    confidence: 0.9,
    target,
    title,
    evidence,
    suggestion: suggestions.join(' '),
    related: [],
  };
}

const definition = (tool: Tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema });

const byteSize = (value: unknown): number => Buffer.byteLength(canonicalJson(value), 'utf8');
