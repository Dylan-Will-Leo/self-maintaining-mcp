import {
  type AnalyserPrompt as SharedAnalyserPrompt,
  type AnalyserPromptSpec as SharedAnalyserPromptSpec,
  buildAnalyserPrompt,
  DATA_RULES,
} from '../../shared/index.js';
import type { AnalyserName } from '../finding.js';

export { type AnalyserPromptMode, RULE_FINDINGS_KEY } from '../../shared/index.js';

export const OUTPUT_RULES = `Report each finding with:
- target: one of the allowed targets
- urgency: one of the urgencies listed above
- title: one line
- evidence: at least one item, each with source (logs, tools, config, permissions or source), ref and a one-line detail. A source ref is file:line from the source data
- suggestion: what to change, at most three sentences, no patch

Return no findings rather than guess.`;

export type AnalyserPromptSpec = SharedAnalyserPromptSpec<AnalyserName>;
export type AnalyserPrompt = SharedAnalyserPrompt<AnalyserName>;

export const analyserPrompt = (spec: AnalyserPromptSpec): AnalyserPrompt => buildAnalyserPrompt(spec, { dataRules: DATA_RULES, outputRules: OUTPUT_RULES });
