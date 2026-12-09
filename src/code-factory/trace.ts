import { createHash } from 'node:crypto';
import { appendFile } from 'node:fs/promises';
import { z } from 'zod';
import { canonicalJson, type Clock, redactSecrets, type SecretRules, TimestampSchema } from '../shared/index.js';
import { SPECIALIST_NAMES } from './routing.js';

const version = z.int().positive();

export const TraceSchema = z
  .strictObject({
    id: z.string().regex(/^[0-9a-f]{16}$/),
    run: z.string().min(1),
    workItem: z.string().min(1).optional(),
    revisionOf: z.int().positive().optional(),  // the review comment a revision answers
    server: z.string().min(1).optional(),  // the MCP server the run worked on. None on an outcome trace
    agent: z.enum(['orchestrator', 'tester', 'reviewer', ...SPECIALIST_NAMES]),
    step: z.string().min(1),
    ts: TimestampSchema,
    // The memory and prompt versions the step loaded. Empty for a step that calls no model.
    versions: z
      .strictObject({ skill: version.optional(), analyserSkills: z.record(z.string(), version).optional(), examples: z.record(z.string(), version).optional(), lessons: version.optional(), server: version.optional(), prompt: version.optional() })
      .readonly(),
    toolCalls: z.array(z.strictObject({ tool: z.string().min(1), argsHash: z.string().regex(/^[0-9a-f]{64}$/), ok: z.boolean() }).readonly()).readonly(),
    diffSummary: z.string().optional(),  // files and line counts, never file contents
    costUsd: z.number().nonnegative().optional(),  // what the step's model calls cost. None on a step that charged no call
    checks: z.array(z.strictObject({ command: z.enum(['npm test', 'npm run lint', 'npm run typecheck']), passed: z.boolean() }).readonly()).readonly().optional(),
    rerun: z.strictObject({ analysers: z.array(z.string()).readonly(), remaining: z.array(z.string()).readonly(), toConfirm: z.array(z.string()).readonly() }).readonly().optional(),
    commit: z.string().min(1).optional(),
    result: z.enum(['passed', 'failed', 'approved', 'changes-requested', 'needs-person']).optional(),
    comments: z.array(z.string()).readonly().optional(),  // the reviewer's, on a review step
    // Added once the PR closes, on an outcome trace per commit.
    outcome: z
      .strictObject({
        pr: z.enum(['merged', 'changes-requested', 'closed']),
        comments: z.array(z.strictObject({ path: z.string(), body: z.string() }).readonly()).readonly(),
      })
      .readonly()
      .optional(),
  })
  .refine((trace) => (trace.result === undefined) !== (trace.outcome === undefined), { message: 'a trace has either a result or an outcome', path: ['result'] })
  .readonly();

export type Trace = z.infer<typeof TraceSchema>;

export type TraceStep = Omit<Trace, 'id' | 'run' | 'ts'>;

export type ToolCall = Trace['toolCalls'][number];

export type TraceSink = { readonly write: (trace: Trace) => Promise<void> };

export type MemoryTraceSink = TraceSink & { readonly traces: readonly Trace[] };

export function createMemoryTraceSink(): MemoryTraceSink {
  const traces: Trace[] = [];
  return {
    traces,
    write: (trace) => {
      traces.push(trace);
      return Promise.resolve();
    },
  };
}

export function createJsonlTraceSink(path: string): TraceSink {
  return { write: (trace) => appendFile(path, `${JSON.stringify(trace)}\n`, 'utf8') };
}

export class InvalidTraceLog extends Error {
  override readonly name = 'InvalidTraceLog';
}

/** Parses a JSONL trace log, one `Trace` per line. Blank lines are skipped. */
export function parseTraceLog(text: string): Trace[] {
  return text.split(/\r?\n/).flatMap((line, i) => {
    if (line.trim() === '') return [];
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch (error) {
      throw new InvalidTraceLog(`line ${i + 1}: not JSON`, { cause: error });
    }
    const result = TraceSchema.safeParse(value);
    if (!result.success) throw new InvalidTraceLog(`line ${i + 1}: ${z.prettifyError(result.error)}`, { cause: result.error });
    return [result.data];
  });
}

export type Tracer = (step: TraceStep, key?: string) => Promise<Trace>;  // key: what makes the trace unique in its run, in place of its count

// revisionOf: set for a revision of the run, on every trace and in every id, so its ids never repeat the run's.
export type TracerOptions = { readonly run: string; readonly server?: string; readonly revisionOf?: number; readonly sink: TraceSink; readonly clock: Clock; readonly rules: SecretRules };

// Fills in the run, time and id, redacts every string, and writes the trace. Ids count up within the run unless a key is
// given, since a fixed clock can give two steps the same time.
export function createTracer({ run, server, revisionOf, sink, clock, rules }: TracerOptions): Tracer {
  let count = 0;
  const scope = revisionOf === undefined ? run : `${run}:revision-${revisionOf}`;
  return async (step, key) => {
    count += 1;
    const base = { id: hash(`${scope}:${key ?? count}`), run, ...(server === undefined ? {} : { server }), ...(revisionOf === undefined ? {} : { revisionOf }), ts: clock().toISOString() };
    const trace = TraceSchema.parse(redactStrings({ ...base, ...step }, rules));
    await sink.write(trace);
    return trace;
  };
}

/** Hashes tool call arguments like `UsageEvent.argsHash`, so a trace never holds them. */
export const hashArgs = (args: unknown): string => createHash('sha256').update(canonicalJson(args)).digest('hex');

/** `path +added -deleted` for each file a unified diff changes. Never any of its lines. */
export function summarizeDiff(diff: string): string {
  const files: { path: string; added: number; deleted: number }[] = [];
  for (const line of diff.split('\n')) {
    const header = /^diff --git a\/.+ b\/(.+)$/.exec(line);
    if (header?.[1] !== undefined) files.push({ path: header[1], added: 0, deleted: 0 });
    const file = files.at(-1);
    if (file === undefined || line.startsWith('+++') || line.startsWith('---')) continue;
    if (line.startsWith('+')) file.added += 1;
    else if (line.startsWith('-')) file.deleted += 1;
  }
  return files.length === 0 ? 'no changes' : files.map(({ path, added, deleted }) => `${path} +${added} -${deleted}`).join(', ');
}

function redactStrings(value: unknown, rules: SecretRules): unknown {
  if (typeof value === 'string') return redactSecrets(value, rules);
  if (Array.isArray(value)) return value.map((item) => redactStrings(item, rules));
  if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactStrings(item, rules)]));
  return value;
}

const hash = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);
