import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { BaseMessage } from '@langchain/core/messages';
import { OutputParserException } from '@langchain/core/output_parsers';
import { z } from 'zod';
import type { AdaptContext } from './adapt-context.js';
import { errorReason } from './error-reason.js';
import type { Analyser, ModelStep } from './analyser.js';
import { EvidenceSchema, type Finding, type RuleFinding, UrgencySchema } from './finding.js';
import { findingId } from './finding-id.js';
import { asData, REPAIR_PROMPT, RULE_FINDINGS_KEY } from './prompts/shared.js';
import type { Signals } from './signals.js';

export const ModelFindingsSchema = z.strictObject({
  findings: z.array(
    z.strictObject({
      target: z.string().min(1),
      urgency: UrgencySchema,
      title: z.string().min(1),
      evidence: z.array(EvidenceSchema).min(1),
      suggestion: z.string().min(1),
    }),
  ),
});

type ModelFindings = z.infer<typeof ModelFindingsSchema>;

export type ModelStepFailure = { readonly reason: string; readonly attempts: number; readonly output?: string };

export type ModelStepOutcome = { readonly findings: readonly Finding[] } | { readonly failure: ModelStepFailure };

type Attempt = { readonly findings: ModelFindings } | { readonly invalid: string; readonly output: string };

export type ModelStepRun = {
  readonly analyser: Analyser;
  readonly step: ModelStep;
  readonly ctx: AdaptContext;
  readonly signals: Signals;
  readonly ruleFindings: readonly RuleFinding[];
};

export async function runModelStep(run: ModelStepRun, model: BaseChatModel, confidence: number): Promise<ModelStepOutcome> {
  const { analyser, step, ctx, signals, ruleFindings } = run;
  const structured = model.withStructuredOutput(ModelFindingsSchema, { name: analyser.name, method: 'functionCalling' });
  let attempts = 0;
  const attempt = async (messages: BaseMessage[], targets: ReadonlySet<string>): Promise<Attempt> => {
    attempts += 1;
    const output = await invoke(() => structured.invoke(messages));
    return 'invalid' in output ? output : check(output.value, targets, ctx);
  };

  try {
    const targets = step.targets(ctx, signals);
    const messages = await step.prompt.template.formatMessages(promptInput(step.input(ctx, signals, ruleFindings), ruleFindings));
    const first = await attempt(messages, targets);
    if (!('invalid' in first)) return { findings: first.findings.findings.map((f) => toFinding(analyser, step, f, confidence)) };

    const repair = await REPAIR_PROMPT.formatMessages({ error: first.invalid, output: asData(first.output) });
    const final = await attempt([...messages, ...repair], targets);
    if ('invalid' in final) return { failure: { reason: `invalid output: ${final.invalid}`, attempts, output: final.output } };
    return { findings: final.findings.findings.map((f) => toFinding(analyser, step, f, confidence)) };
  } catch (error) {
    return { failure: { reason: errorReason(error), attempts } };
  }
}

const promptInput = (input: Record<string, string>, ruleFindings: readonly RuleFinding[]): Record<string, string> => ({
  ...Object.fromEntries(Object.entries(input).map(([key, value]) => [key, asData(value)])),
  [RULE_FINDINGS_KEY]: asData(JSON.stringify(ruleFindings.map(({ target, urgency, title }) => ({ target, urgency, title })))),
});

async function invoke(call: () => Promise<unknown>): Promise<{ readonly value: unknown } | { readonly invalid: string; readonly output: string }> {
  try {
    return { value: await call() };
  } catch (error) {
    if (error instanceof OutputParserException) return { invalid: error.message, output: error.llmOutput ?? '' };
    throw error;
  }
}

function check(value: unknown, targets: ReadonlySet<string>, ctx: AdaptContext): Attempt {
  const output = JSON.stringify(value ?? null);
  const parsed = ModelFindingsSchema.safeParse(value);
  if (!parsed.success) return { invalid: z.prettifyError(parsed.error).replaceAll('\n', ' '), output };
  for (const finding of parsed.data.findings) {
    if (!targets.has(finding.target)) return { invalid: `target ${finding.target} is not one of the allowed targets`, output };
    const badRef = finding.evidence.find((e) => e.source === 'source' && !isSourceLine(e.ref, ctx));
    if (badRef !== undefined) return { invalid: `source ref ${badRef.ref} is not a line in the source`, output };
  }
  return { findings: parsed.data };
}

function isSourceLine(ref: string, ctx: AdaptContext): boolean {
  const match = /^(.+):(\d+)$/.exec(ref);
  const [path, line] = match === null ? [ref, undefined] : [match[1], Number(match[2])];
  const file = ctx.source?.find((f) => f.path === path);
  if (file === undefined) return false;
  return line === undefined || (line >= 1 && line <= file.content.split('\n').length);
}

function toFinding(analyser: Analyser, step: ModelStep, finding: ModelFindings['findings'][number], confidence: number): Finding {
  const target = { kind: step.targetKind, name: finding.target };
  return {
    id: findingId(analyser.name, target, 'model'),
    analyser: analyser.name,
    category: analyser.category,
    method: 'model',
    urgency: finding.urgency,
    confidence,
    target,
    title: finding.title,
    evidence: step.evidenceDetail === undefined ? finding.evidence : finding.evidence.map((e) => ({ ...e, detail: step.evidenceDetail?.(e.detail) ?? e.detail })),
    suggestion: finding.suggestion,
    related: [],
  };
}
