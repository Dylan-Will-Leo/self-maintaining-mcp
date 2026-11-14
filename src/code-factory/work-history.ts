import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { redactSecrets, type SecretRules, TargetSchema } from '../shared/index.js';
import { SPECIALIST_NAMES } from './routing.js';
import { type Trace, TraceSchema, type TraceSink } from './trace.js';

// Anything that turns text into a vector: createEmbeddings(config), or a fake in tests.
export type Embedder = { readonly embedQuery: (text: string) => Promise<number[]> };

export const PastWorkItemSchema = z
  .strictObject({
    run: z.string().min(1),
    workItem: z.string().min(1),
    specialist: z.enum(SPECIALIST_NAMES),
    analysers: z.array(z.string().min(1)).readonly(),
    target: TargetSchema,
    summary: z.string(),  // the findings' analyser, target and titles. Never file contents
    status: z.enum(['committed', 'needs-person', 'dead-lettered']),
    diffSummary: z.string().optional(),  // files and line counts, as in traces
    reviewRounds: z.int().nonnegative(),
    pr: z.enum(['merged', 'changes-requested', 'closed']).optional(),  // once the PR closes
  })
  .readonly();

export type PastWorkItem = z.infer<typeof PastWorkItemSchema>;

export type SimilarWork = PastWorkItem & { readonly similarity: number };

export type SimilarWorkQuery = { readonly analyser: string; readonly text: string; readonly limit?: number };

// Traces and past work items in one store, behind an interface a Postgres version can implement too.
export type WorkHistory = TraceSink & {
  readonly readTraces: () => Promise<Trace[]>;
  readonly recordWorkItem: (item: Omit<PastWorkItem, 'pr'>) => Promise<void>;
  readonly findSimilar: (query: SimilarWorkQuery) => Promise<SimilarWork[]>;
  readonly close: () => void;
};

export type SqliteWorkHistoryOptions = { readonly path: string; readonly embedder: Embedder; readonly rules: SecretRules };

const DEFAULT_LIMIT = 3;

// Plain TEXT and INTEGER columns, and vectors as JSON arrays, so the rows copy to Postgres and pgvector as they are.
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS traces (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    run TEXT NOT NULL,
    work_item TEXT,
    agent TEXT NOT NULL,
    body TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS work_items (
    run TEXT NOT NULL,
    work_item TEXT NOT NULL,
    analyser TEXT NOT NULL,
    body TEXT NOT NULL,
    pr TEXT,
    embedding TEXT NOT NULL,
    PRIMARY KEY (run, work_item, analyser)
  );
  CREATE INDEX IF NOT EXISTS work_items_by_analyser ON work_items (analyser);
`;

const TraceRowSchema = z.object({ body: z.string() });
const WorkItemRowSchema = z.object({ body: z.string(), pr: z.string().nullable(), embedding: z.string() });
const EmbeddingSchema = z.array(z.number());

export function createSqliteWorkHistory({ path, embedder, rules }: SqliteWorkHistoryOptions): WorkHistory {
  const db = new DatabaseSync(path);
  db.exec(SCHEMA);
  const redact = (text: string) => redactSecrets(text, rules);

  const insertTrace = db.prepare('INSERT INTO traces (id, run, work_item, agent, body) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET body = excluded.body');
  const setOutcome = db.prepare('UPDATE work_items SET pr = ? WHERE run = ? AND work_item = ?');
  const selectTraces = db.prepare('SELECT body FROM traces ORDER BY seq');
  const insertWorkItem = db.prepare(
    'INSERT INTO work_items (run, work_item, analyser, body, embedding) VALUES (?, ?, ?, ?, ?) ON CONFLICT (run, work_item, analyser) DO UPDATE SET body = excluded.body, embedding = excluded.embedding',
  );
  const selectByAnalyser = db.prepare('SELECT body, pr, embedding FROM work_items WHERE analyser = ?');

  return {
    write: (trace) => {
      const parsed = TraceSchema.parse(trace);
      insertTrace.run(parsed.id, parsed.run, parsed.workItem ?? null, parsed.agent, JSON.stringify(parsed));
      if (parsed.outcome !== undefined && parsed.workItem !== undefined) setOutcome.run(parsed.outcome.pr, parsed.run, parsed.workItem);
      return Promise.resolve();
    },
    readTraces: () => Promise.resolve(selectTraces.all().map((row) => TraceSchema.parse(JSON.parse(TraceRowSchema.parse(row).body)))),
    recordWorkItem: async (item) => {
      const redacted = PastWorkItemSchema.parse({ ...item, summary: redact(item.summary), ...(item.diffSummary === undefined ? {} : { diffSummary: redact(item.diffSummary) }) });
      const embedding = JSON.stringify(await embedder.embedQuery(redacted.summary));
      for (const analyser of redacted.analysers) insertWorkItem.run(redacted.run, redacted.workItem, analyser, JSON.stringify(redacted), embedding);
    },
    findSimilar: async ({ analyser, text, limit = DEFAULT_LIMIT }) => {
      const query = await embedder.embedQuery(redact(text));
      return selectByAnalyser
        .all(analyser)
        .map((row) => {
          const { body, pr, embedding } = WorkItemRowSchema.parse(row);
          const item = PastWorkItemSchema.parse({ ...JSON.parse(body), ...(pr === null ? {} : { pr }) });
          return { ...item, similarity: cosine(query, EmbeddingSchema.parse(JSON.parse(embedding))) };
        })
        .toSorted((a, b) => b.similarity - a.similarity)
        .slice(0, limit);
    },
    close: () => {
      db.close();
    },
  };
}

function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    dot += (a[i] ?? 0) * (b[i] ?? 0);
    normA += (a[i] ?? 0) ** 2;
    normB += (b[i] ?? 0) ** 2;
  }
  return normA === 0 || normB === 0 ? 0 : dot / Math.sqrt(normA * normB);
}
