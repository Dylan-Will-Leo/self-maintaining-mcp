import { z } from 'zod';
import { TimestampSchema } from '../shared/index.js';

export const UsageEventSchema = z
  .strictObject({
    ts: TimestampSchema,
    userId: z.string().min(1),
    sessionId: z.string().min(1),
    tool: z.string().min(1),
    argsHash: z.string().regex(/^[0-9a-f]{64}$/),
    durationMs: z.number().nonnegative(),
    outcome: z.enum(['ok', 'error', 'denied']),
    errorCode: z.string().min(1).optional(),
    outputBytes: z.int().nonnegative(),
  })
  .readonly();

export type UsageEvent = z.infer<typeof UsageEventSchema>;
