import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { type Evidence, findingId } from '../../shared/index.js';
import type { AnalyserSettings } from '../adapt-settings.js';
import type { Analyser } from '../analyser.js';
import type { RuleFinding } from '../finding.js';
import { listPhrase } from './list-phrase.js';

const TYPE_KEYWORDS = ['type', 'enum', 'const', 'anyOf', 'oneOf'] as const;

type Typing = { readonly kind: 'typed' } | { readonly kind: 'untyped' } | { readonly kind: 'broken-ref' | 'remote-ref'; readonly ref: string } | { readonly kind: 'too-deep' };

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

function check(tool: Tool, { readVerbs, maxRefDepth, urgency, confidence }: AnalyserSettings<'tool-schema'>): RuleFinding | undefined {
  const params = Object.entries(tool.inputSchema.properties ?? {});
  const undescribed = params.filter(([, schema]) => !hasDescription(schema)).map(([param]) => param);
  const typings = params.map(([param, schema]) => [param, typingOf(schema, tool.inputSchema, maxRefDepth)] as const);
  const untyped = typings.filter(([, typing]) => typing.kind === 'untyped').map(([param]) => param);
  const badRefs = typings.filter(([, typing]) => typing.kind !== 'typed' && typing.kind !== 'untyped');
  const isMissingReadOnlyHint = readVerbs.some((verb) => tool.name.startsWith(verb)) && tool.annotations?.readOnlyHint !== true;

  const paramRef = (param: string) => `${tool.name}.inputSchema.properties.${param}`;
  const evidence: Evidence[] = [
    ...undescribed.map((param): Evidence => ({ source: 'tools', ref: paramRef(param), detail: `${tool.name}.${param} has no description` })),
    ...untyped.map((param): Evidence => ({ source: 'tools', ref: paramRef(param), detail: `${tool.name}.${param} has no type` })),
    ...badRefs.map(([param, typing]): Evidence => ({ source: 'tools', ref: paramRef(param), detail: `${tool.name}.${param}'s ${refProblem(typing, maxRefDepth)}` })),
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
      ...(badRefs.length > 0 ? [`Point the $ref of ${listPhrase(badRefs.map(([param]) => param))} at a schema defined in the tool, such as under $defs.`] : []),
      ...(isMissingReadOnlyHint ? [`Mark ${tool.name} readOnlyHint: true.`] : []),
    ].join(' '),
    related: [],
  };
}

const hasDescription = (schema: unknown): boolean =>
  isRecord(schema) && typeof schema['description'] === 'string' && schema['description'] !== '';

// JSON Schema 2020-12 types a value through a $ref or a combining keyword too. Only local refs are followed: clients
// must not fetch a remote one, and reject a schema they can't resolve, so a remote ref is a problem of its own.
function typingOf(schema: unknown, root: unknown, refsLeft: number): Typing {
  if (!isRecord(schema)) return { kind: 'untyped' };
  if (TYPE_KEYWORDS.some((keyword) => keyword in schema)) return { kind: 'typed' };
  const ref = schema['$ref'];
  if (typeof ref === 'string') {
    if (!ref.startsWith('#')) return { kind: 'remote-ref', ref };
    if (refsLeft === 0) return { kind: 'too-deep' };
    const target = resolvePointer(root, ref.slice(1));
    return target === undefined ? { kind: 'broken-ref', ref } : typingOf(target, root, refsLeft - 1);
  }
  const branches = [...asArray(schema['allOf']), ...('if' in schema ? [schema['then'], schema['else']] : []), ...('not' in schema ? [schema['not']] : [])]
    .filter((branch) => branch !== undefined)
    .map((branch) => typingOf(branch, root, refsLeft));
  return branches.find((typing) => typing.kind === 'typed') ?? branches.find((typing) => typing.kind !== 'untyped') ?? { kind: 'untyped' };
}

// An RFC 6901 pointer, as a $ref fragment: percent-encoded, with ~1 for / and ~0 for ~.
function resolvePointer(root: unknown, fragment: string): unknown {
  if (fragment === '') return root;
  if (!fragment.startsWith('/')) return undefined;
  let node = root;
  for (const token of fragment.slice(1).split('/')) {
    const key = safeDecode(token)?.replaceAll('~1', '/').replaceAll('~0', '~');
    if (key === undefined || !isRecord(node) || !Object.hasOwn(node, key)) return undefined;
    node = node[key];
  }
  return node;
}

const safeDecode = (token: string): string | undefined => {
  try {
    return decodeURIComponent(token);
  } catch {
    return undefined;
  }
};

const refProblem = (typing: Typing, maxRefDepth: number): string => {
  switch (typing.kind) {
    case 'broken-ref':
      return `$ref ${typing.ref} doesn't resolve in the schema`;
    case 'remote-ref':
      return `$ref ${typing.ref} is remote, and clients don't fetch remote refs`;
    case 'too-deep':
      return `$ref chain is longer than ${maxRefDepth} or loops`;
    case 'typed':
    case 'untyped':
      return '';
    default: {
      const unknown: never = typing;
      return unknown;
    }
  }
};

const asArray = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
