import { createHash } from 'node:crypto';
import { appendFile } from 'node:fs/promises';
import { z } from 'zod';
import { AnalyserNameSchema } from './finding.js';
import { redactSecrets } from './redact.js';
import { TimestampSchema } from './timestamp.js';

const MAX_OUTPUT_LENGTH = 4_000;

export const DeadLetterSchema = z
  .strictObject({
    id: z.string().min(1),
    analyser: AnalyserNameSchema,
    server: z.string().min(1),
    window: z.strictObject({ from: TimestampSchema, to: TimestampSchema }).readonly(),
    generatedAt: TimestampSchema,
    reason: z.string().min(1),
    attempts: z.int().nonnegative(),
    promptVersion: z.int().positive(),
    output: z.string().max(MAX_OUTPUT_LENGTH).optional(),
  })
  .readonly();

export type DeadLetter = z.infer<typeof DeadLetterSchema>;

export type DeadLetterInput = Omit<DeadLetter, 'id'>;

export function createDeadLetter({ output, ...input }: DeadLetterInput): DeadLetter {
  const { analyser, server, window, generatedAt } = input;
  const id = createHash('sha256').update(`${analyser}:${server}:${window.from}:${window.to}:${generatedAt}`).digest('hex').slice(0, 16);
  // Redact before truncating, so a cut can't leave part of a secret behind.
  return { id, ...input, ...(output === undefined ? {} : { output: redactSecrets(output).slice(0, MAX_OUTPUT_LENGTH) }) };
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
