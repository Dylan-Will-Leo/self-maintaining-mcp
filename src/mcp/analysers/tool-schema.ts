import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { type Evidence, findingId } from '../../shared/index.js';
import type { AnalyserSettings } from '../adapt-settings.js';
import type { Analyser } from '../analyser.js';
import type { RuleFinding } from '../finding.js';
import { listPhrase } from './list-phrase.js';

const TYPE_KEYWORDS = ['type', 'enum', 'const', 'anyOf', 'oneOf'] as const;

export function createToolSchemaAnalyser(settings: AnalyserSettings<'tool-schema'>): Analyser {
  return {
    name: 'tool-schema',
    category: 'optimisation',
    appliesTo: (ctx) => ctx.tools.length > 0,
    analyse: (ctx) =>
      Promise.resolve(
        ctx.tools.flatMap((tool) => {
          const finding = check(tool, settings);
          return finding === undefined ? [] : [finding];
        }),
      ),
  };
}

function check(tool: Tool, { readVerbs, urgency, confidence }: AnalyserSettings<'tool-schema'>): RuleFinding | undefined {
  const params = Object.entries(tool.inputSchema.properties ?? {});
  const undescribed = params.filter(([, schema]) => !hasDescription(schema)).map(([param]) => param);
  const untyped = params.filter(([, schema]) => !hasType(schema)).map(([param]) => param);
  const isMissingReadOnlyHint = readVerbs.some((verb) => tool.name.startsWith(verb)) && tool.annotations?.readOnlyHint !== true;

  const paramRef = (param: string) => `${tool.name}.inputSchema.properties.${param}`;
  const evidence: Evidence[] = [
    ...undescribed.map((param): Evidence => ({ source: 'tools', ref: paramRef(param), detail: `${tool.name}.${param} has no description` })),
    ...untyped.map((param): Evidence => ({ source: 'tools', ref: paramRef(param), detail: `${tool.name}.${param} has no type` })),
    ...(isMissingReadOnlyHint
      ? [{ source: 'tools', ref: `${tool.name}.annotations`, detail: `${tool.name} has no readOnlyHint` } as const]
      : []),
  ];
  if (evidence.length === 0) return undefined;

  const target = { kind: 'tool', name: tool.name } as const;
  return {
    id: findingId('tool-schema', target),
    analyser: 'tool-schema',
    category: 'optimisation',
    urgency,
    confidence,
    target,
    title: `${tool.name} has ${evidence.length} schema problem${evidence.length === 1 ? '' : 's'}`,
    evidence,
    suggestion: [
      ...(undescribed.length > 0 ? [`Describe ${listPhrase(undescribed)} in one line${undescribed.length === 1 ? '' : ' each'}.`] : []),
      ...(untyped.length > 0 ? [`Give ${listPhrase(untyped)} a type.`] : []),
      ...(isMissingReadOnlyHint ? [`Mark ${tool.name} readOnlyHint: true.`] : []),
    ].join(' '),
    related: [],
  };
}

const hasDescription = (schema: unknown): boolean =>
  isRecord(schema) && typeof schema['description'] === 'string' && schema['description'] !== '';

const hasType = (schema: unknown): boolean => isRecord(schema) && TYPE_KEYWORDS.some((keyword) => keyword in schema);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
