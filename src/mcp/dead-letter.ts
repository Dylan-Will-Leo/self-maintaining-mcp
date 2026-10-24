import { createHash } from 'node:crypto';
import { appendFile } from 'node:fs/promises';
import { z } from 'zod';
import { AnalyserNameSchema } from './finding.js';
import { redactSecrets } from './redact.js';
import { TimestampSchema } from './timestamp.js';

const MAX_OUTPUT_LENGTH = 4_000;

const failedStep = {
  id: z.string().min(1),
  analyser: AnalyserNameSchema,
  server: z.string().min(1),
  window: z.strictObject({ from: TimestampSchema, to: TimestampSchema }).readonly(),
  generatedAt: TimestampSchema,
  reason: z.string().min(1),
};

export const DeadLetterSchema = z
  .discriminatedUnion('method', [
    z.strictObject({ ...failedStep, method: z.literal('rules') }),
    z.strictObject({
      ...failedStep,
      method: z.literal('model'),
      attempts: z.int().nonnegative(),
      promptVersion: z.int().positive(),
      output: z.string().max(MAX_OUTPUT_LENGTH).optional(),
    }),
  ])
  .readonly();

export type DeadLetter = z.infer<typeof DeadLetterSchema>;

type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;

export type DeadLetterInput = WithoutId<DeadLetter>;

type ModelDeadLetter = Extract<DeadLetter, { method: 'model' }>;
type RulesDeadLetter = Extract<DeadLetter, { method: 'rules' }>;

export function createDeadLetter(input: WithoutId<ModelDeadLetter>): ModelDeadLetter;
export function createDeadLetter(input: WithoutId<RulesDeadLetter>): RulesDeadLetter;
export function createDeadLetter(input: DeadLetterInput): DeadLetter;
export function createDeadLetter(input: DeadLetterInput): DeadLetter {
  const { analyser, method, server, window, generatedAt } = input;
  const id = createHash('sha256').update(`${analyser}:${method}:${server}:${window.from}:${window.to}:${generatedAt}`).digest('hex').slice(0, 16);
  if (input.method === 'rules' || input.output === undefined) return { id, ...input };
  // Redact before truncating, so a cut can't leave part of a secret behind.
  return { id, ...input, output: redactSecrets(input.output).slice(0, MAX_OUTPUT_LENGTH) };
}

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
