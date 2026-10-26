import type { AnalyserSettings } from '../adapt-settings.js';
import type { Analyser } from '../analyser.js';
import { canonicalJson } from '../canonical-json.js';
import type { Evidence, RuleFinding } from '../finding.js';
import { findingId } from '../finding-id.js';
import { INPUT_INJECTION_PROMPT } from '../prompts/input-injection.js';
import { findToolHandlers, lineAt, type ToolHandler } from './tool-handlers.js';

const TEMPLATE = /`(?:\\[\s\S]|[^`\\])*`/g;
const CONSTRAINED = /\.(?:regex|enum|max)\(|^z\.(?:enum|literal|number|int|boolean)\(/;

type Sink = { readonly label: string; readonly matches: (text: string, param: string) => boolean };

// The file path sink depends on the argument's name, so it can't be a pattern in config/adapt.yaml.
const FILE_PATH_SINK: Sink = { label: 'file path', matches: (text, param) => pathNextTo(param).test(text) };

export function createInputInjectionAnalyser(settings: AnalyserSettings<'input-injection'>): Analyser {
  const sinks: readonly Sink[] = [...settings.sinks.map(({ label, pattern }): Sink => ({ label, matches: (text) => pattern.test(text) })), FILE_PATH_SINK];
  return {
    name: 'input-injection',
    category: 'security',
    appliesTo: (ctx) => ctx.source !== undefined && ctx.source.length > 0,
    analyse: (ctx) =>
      Promise.resolve(
        (ctx.source ?? []).flatMap((file) =>
          findToolHandlers(file).flatMap((handler) => {
            const evidence = sinkEvidence(handler, file.content, sinks);
            return evidence.length === 0 ? [] : [toFinding(handler.tool, evidence, settings)];
          }),
        ),
      ),
    modelStep: {
      prompt: INPUT_INJECTION_PROMPT,
      targetKind: 'tool',
      input: (ctx) => ({
        handlers: canonicalJson(
          (ctx.source ?? []).flatMap(findToolHandlers).map((handler) => ({ tool: handler.tool, path: handler.path, source: numbered(handler) })),
        ),
      }),
      targets: (ctx) => new Set(ctx.tools.map((tool) => tool.name)),
    },
  };
}

function sinkEvidence(handler: ToolHandler, content: string, sinks: readonly Sink[]): Evidence[] {
  return [...handler.body.matchAll(TEMPLATE)].flatMap((template): Evidence[] => {
    const text = template[0].slice(1, -1);
    return [...handler.params].flatMap(([local, key]): Evidence[] => {
      const schema = handler.schema.get(key);
      if (!interpolates(text, local) || (schema !== undefined && CONSTRAINED.test(schema))) return [];
      const sink = sinks.find(({ matches }) => matches(text, local));
      if (sink === undefined) return [];
      const line = lineAt(content, handler.bodyOffset + template.index);
      return [{ source: 'source', ref: `${handler.path}:${line}`, detail: `${local} reaches a ${sink.label} unvalidated` }];
    });
  });
}

const escaped = (name: string): string => name.replaceAll('$', '\\$');

const interpolates = (text: string, param: string): boolean => new RegExp(`\\$\\{\\s*${escaped(param)}\\b`).test(text);

const pathNextTo = (param: string): RegExp => {
  const slot = `\\$\\{\\s*${escaped(param)}\\b[^}]*\\}`;
  return new RegExp(`/${slot}|${slot}(?:/|\\.[A-Za-z0-9]{1,5}\\b)`);
};

const numbered = (handler: ToolHandler): string =>
  handler.call
    .split('\n')
    .map((line, i) => `${handler.startLine + i}: ${line}`)
    .join('\n');

function toFinding(tool: string, evidence: readonly Evidence[], { urgency, confidence }: AnalyserSettings<'input-injection'>): RuleFinding {
  const target = { kind: 'tool', name: tool } as const;
  const sinks = [...new Set(evidence.map((e) => e.detail.replace(/^.* reaches an? (.*) unvalidated$/, '$1')))];
  return {
    id: findingId('input-injection', target),
    analyser: 'input-injection',
    category: 'security',
    urgency,
    confidence,
    target,
    title: `${tool} passes an unvalidated argument to a ${sinks.join(' and a ')}`,
    evidence,
    suggestion: 'Constrain the argument in the input schema, for example z.string().regex(/^[\\w-]+$/), and pass it as an argument, not inside a command string.',
    related: [],
  };
}
