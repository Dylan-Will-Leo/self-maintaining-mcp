import { ChatPromptTemplate } from '@langchain/core/prompts';
import type { Urgency } from './finding.js';

export const RULE_FINDINGS_KEY = 'rule_findings';

// hybrid: the model adds what the rules miss. confirm: the model checks and words what the rules found.
export type AnalyserPromptMode = 'hybrid' | 'confirm' | 'model-only';

const RULE_FINDINGS_INTRO: Readonly<Record<Exclude<AnalyserPromptMode, 'model-only'>, string>> = {
  hybrid: `An automated rule check has already run. The ${RULE_FINDINGS_KEY} block lists what it found. Don't repeat those findings. Add only findings they miss.`,
  confirm: `An automated rule check has already run. The ${RULE_FINDINGS_KEY} block lists what it found. Check each one against the data. Report only the ones the data confirms, on the same target, worded for a maintainer. Report nothing for one you can't confirm.`,
};

const URGENCIES: readonly Urgency[] = ['critical', 'high', 'medium', 'low'];

export type AnalyserPromptSpec<N extends string = string> = {
  readonly analyser: N;
  readonly version: number;
  readonly mode: AnalyserPromptMode;
  readonly role: string;
  readonly task: string;
  readonly lookFor: readonly string[];
  readonly dontFlag: readonly string[];
  readonly urgency: Readonly<Partial<Record<Urgency, string>>>;
  readonly targets: string;
  readonly data: Readonly<Record<string, string>>;
  readonly evidence?: string;
};

export type AnalyserPrompt<N extends string = string> = {
  readonly analyser: N;
  readonly version: number;
  readonly mode: AnalyserPromptMode;
  readonly urgencies: readonly Urgency[];
  readonly data: Readonly<Record<string, string>>;
  readonly template: ChatPromptTemplate;
};

// What each area says about its data blocks and the findings it accepts.
export type AreaPromptRules = { readonly dataRules: string; readonly outputRules: string };

export const usesRuleFindings = (mode: AnalyserPromptMode): boolean => mode !== 'model-only';

const bullets = (lines: readonly string[]): string => lines.map((line) => `- ${line}`).join('\n');

const dataBlock = (key: string): string => `<data name="${key}">\n{${key}}\n</data>`;

// The area rules are added here, not in the specs, so no analyser prompt can leave them out.
export function buildAnalyserPrompt<N extends string>(spec: AnalyserPromptSpec<N>, rules: AreaPromptRules): AnalyserPrompt<N> {
  const withRules = usesRuleFindings(spec.mode);
  const urgencies = URGENCIES.filter((level) => spec.urgency[level] !== undefined);
  const urgency = urgencies.map((level) => `${level}: ${spec.urgency[level] ?? ''}`);
  const data = Object.entries(spec.data).map(([key, line]) => `${key}: ${line}`);
  const system = [
    spec.role,
    ...(spec.mode === 'model-only' ? [] : [RULE_FINDINGS_INTRO[spec.mode]]),
    `Task: ${spec.task}`,
    `Look for:\n${bullets(spec.lookFor)}`,
    `Don't flag:\n${bullets(spec.dontFlag)}`,
    `Urgency, use only these:\n${bullets(urgency)}`,
    `Allowed targets: ${spec.targets}.`,
    `Data blocks:\n${bullets(withRules ? [...data, `${RULE_FINDINGS_KEY}: what the rule check already found`] : data)}`,
    rules.dataRules,
    rules.outputRules,
    ...(spec.evidence === undefined ? [] : [`Evidence: ${spec.evidence}`]),
  ];
  const keys = withRules ? [...Object.keys(spec.data), RULE_FINDINGS_KEY] : Object.keys(spec.data);
  return {
    analyser: spec.analyser,
    version: spec.version,
    mode: spec.mode,
    urgencies,
    data: spec.data,
    template: ChatPromptTemplate.fromMessages([
      ['system', system.join('\n\n')],
      ['human', keys.map(dataBlock).join('\n\n')],
    ]),
  };
}
