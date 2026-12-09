import { z } from 'zod';
import { FindingMethodSchema, FindingSchema, TargetSchema, TimestampSchema, UrgencySchema } from '../shared/index.js';
import { MemoryAgentSchema } from './memory-store.js';
import { SPECIALIST_NAMES } from './routing.js';
import { CHECK_COMMANDS, HandoffSchema } from './work-item-graph.js';

const id = z.string().min(1);
const usd = z.number().nonnegative();
const tokens = z.int().nonnegative();

const WorkItemSchema = z
  .strictObject({
    id,
    specialist: z.enum(SPECIALIST_NAMES),
    target: TargetSchema,
    findings: z.array(FindingSchema).readonly(),
    urgency: UrgencySchema,
    handoff: z.strictObject({ from: id, reason: id }).readonly().optional(),
  })
  .readonly();

const WorkItemOutcomeSchema = z.discriminatedUnion('status', [
  z
    .strictObject({
      workItem: id,
      status: z.literal('committed'),
      commit: id,
      reviewRounds: tokens,
      checks: z.array(z.strictObject({ command: z.enum(CHECK_COMMANDS), passed: z.boolean() }).readonly()).readonly(),
      rerun: z.strictObject({ analysers: z.array(id).readonly(), remaining: z.array(id).readonly(), toConfirm: z.array(id).readonly() }).readonly(),
      comments: z.array(z.string()).readonly(),
      handoffs: z.array(HandoffSchema).readonly(),
    })
    .readonly(),
  z.strictObject({ workItem: id, status: z.literal('needs-person'), reason: z.string() }).readonly(),
  z.strictObject({ workItem: id, status: z.literal('dead-lettered'), agent: z.enum(['orchestrator', ...MemoryAgentSchema.options]), step: id, deadLetter: id, reason: z.string() }).readonly(),
  z.strictObject({ workItem: id, status: z.literal('not-attempted'), reason: z.string() }).readonly(),
]);

export const SkippedFindingSchema = z.strictObject({ finding: FindingSchema, reason: z.enum(['in-flight', 'rejected']), pullRequest: id }).readonly();

export const CodeFactoryRunSchema = z
  .strictObject({
    id,
    server: id,
    branch: id,
    workItems: z.array(WorkItemSchema).readonly(),
    outcomes: z.array(WorkItemOutcomeSchema).readonly(),
    needsPerson: z.array(FindingSchema).readonly(),
    skipped: z.array(SkippedFindingSchema).readonly().default([]),  // runs written before phase 4 have none
    deadLetters: z.array(z.strictObject({ analyser: id, method: FindingMethodSchema, id, reason: id }).readonly()).readonly(),
    window: z.strictObject({ from: TimestampSchema, to: TimestampSchema }).readonly().optional(),
    apiSnapshot: z.strictObject({ from: id, to: id, moved: z.boolean(), open: z.array(id).readonly(), commit: id.optional() }).readonly().optional(),
    cost: z
      .strictObject({
        totalUsd: usd,
        inputTokens: tokens,
        outputTokens: tokens,
        byAgent: z.partialRecord(MemoryAgentSchema, usd).readonly(),
        byWorkItem: z.record(id, usd).readonly(),
      })
      .readonly(),
    pullRequest: id.optional(),
  })
  .readonly();
