import { createHash } from 'node:crypto';
import { appendFile } from 'node:fs/promises';
import { z } from 'zod';
import { redactSecrets, type SecretRules } from './redact.js';
import { TimestampSchema } from './timestamp.js';

const failure = {
  id: z.string().min(1),
  server: z.string().min(1),
  generatedAt: TimestampSchema,
  reason: z.string().min(1),
};

// What an analyser step ran over: an adapt step over a usage log window, a spec step over two spec versions.
const windowScope = { window: z.strictObject({ from: TimestampSchema, to: TimestampSchema }).readonly() };
const specScope = { spec: z.strictObject({ before: z.string().min(1), after: z.string().min(1) }).readonly() };

const failedStep = { ...failure, analyser: z.string().min(1) };
const rulesStep = { ...failedStep, method: z.literal('rules') };
const modelStep = {
  ...failedStep,
  method: z.literal('model'),
  attempts: z.int().nonnegative(),
  promptVersion: z.int().positive(),
  output: z.string().optional(),
};

export const DeadLetterSchema = z
  .union([
    z.strictObject({ ...rulesStep, ...windowScope }),
    z.strictObject({ ...modelStep, ...windowScope }),
    z.strictObject({ ...rulesStep, ...specScope }),
    z.strictObject({ ...modelStep, ...specScope }),
    // A code factory work item that failed a step or ran out of review rounds. agent is an AgentName.
    z.strictObject({ ...failure, method: z.literal('work-item'), agent: z.string().min(1), step: z.string().min(1), workItem: z.string().min(1) }),
  ])
  .readonly();

export type DeadLetter = z.infer<typeof DeadLetterSchema>;

type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;

export type DeadLetterInput = WithoutId<DeadLetter>;

export type AnalyserDeadLetterInput = Exclude<DeadLetterInput, { method: 'work-item' }>;

export type WorkItemDeadLetterInput = Extract<DeadLetterInput, { method: 'work-item' }>;

export type DeadLetterSettings = {
  readonly analysers: { readonly 'secret-exposure': SecretRules };
  readonly report: { readonly deadLetterOutputChars: number };
};

type ModelDeadLetter = Extract<DeadLetter, { method: 'model' }>;
type RulesDeadLetter = Extract<DeadLetter, { method: 'rules' }>;
type WorkItemDeadLetter = Extract<DeadLetter, { method: 'work-item' }>;
type AnalyserDeadLetter = Exclude<DeadLetter, { method: 'work-item' }>;

export function createDeadLetter(input: WithoutId<ModelDeadLetter>, settings: DeadLetterSettings): ModelDeadLetter;
export function createDeadLetter(input: WithoutId<RulesDeadLetter>, settings: DeadLetterSettings): RulesDeadLetter;
export function createDeadLetter(input: WithoutId<WorkItemDeadLetter>, settings: DeadLetterSettings): WorkItemDeadLetter;
export function createDeadLetter(input: AnalyserDeadLetterInput, settings: DeadLetterSettings): AnalyserDeadLetter;
export function createDeadLetter(input: DeadLetterInput, settings: DeadLetterSettings): DeadLetter;
export function createDeadLetter(input: DeadLetterInput, settings: DeadLetterSettings): DeadLetter {
  // A work item's reason can quote test output, so it is cleaned like model output.
  if (input.method === 'work-item') return { id: hash(`work-item:${input.server}:${input.workItem}:${input.agent}:${input.step}:${input.generatedAt}`), ...input, reason: clean(input.reason, settings) };
  const { analyser, method, server, generatedAt } = input;
  const scope = 'window' in input ? `${input.window.from}:${input.window.to}` : `${input.spec.before}:${input.spec.after}`;
  const id = hash(`${analyser}:${method}:${server}:${scope}:${generatedAt}`);
  if (input.method === 'rules' || input.output === undefined) return { id, ...input };
  return { id, ...input, output: clean(input.output, settings) };
}

const hash = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);

// Redact before truncating, so a cut can't leave part of a secret behind.
const clean = (text: string, settings: DeadLetterSettings): string => redactSecrets(text, settings.analysers['secret-exposure']).slice(0, settings.report.deadLetterOutputChars);

export type DeadLetterSink = { readonly write: (deadLetter: DeadLetter) => Promise<void> };

export type MemoryDeadLetterSink = DeadLetterSink & { readonly deadLetters: readonly DeadLetter[] };

export function createMemoryDeadLetterSink(): MemoryDeadLetterSink {
  const deadLetters: DeadLetter[] = [];
  return {
    deadLetters,
    write: (deadLetter) => {
      deadLetters.push(deadLetter);
      return Promise.resolve();
    },
  };
}

export function createJsonlDeadLetterSink(path: string): DeadLetterSink {
  return { write: (deadLetter) => appendFile(path, `${JSON.stringify(deadLetter)}\n`, 'utf8') };
}
